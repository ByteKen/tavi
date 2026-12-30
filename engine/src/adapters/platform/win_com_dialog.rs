#[cfg(windows)]
use std::path::PathBuf;

/// Opens a native Windows Explorer Save File dialog (`IFileSaveDialog`) on a dedicated
/// COM STA thread so it never blocks WebView2 or Tauri's async runtime.
#[cfg(windows)]
pub fn pick_save_file_dialog(default_name: &str) -> Option<PathBuf> {
    let name_owned = default_name.to_string();
    std::thread::spawn(move || unsafe { win_com::run_save_dialog(&name_owned) })
        .join().ok().flatten()
}

/// Opens a native Windows Explorer folder picker (`IFileOpenDialog` with `FOS_PICKFOLDERS`)
/// on a dedicated COM STA thread.
#[cfg(windows)]
pub fn pick_folder_dialog_win(title: &str) -> Option<String> {
    let title_owned = title.to_string();
    std::thread::spawn(move || unsafe { win_com::run_folder_dialog(&title_owned) })
        .join().ok().flatten()
}

#[cfg(windows)]
mod win_com {
    use std::ffi::c_void;
    use std::path::{Path, PathBuf};
    use windows_sys::core::GUID;
    use windows_sys::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };

    const CLSID_FILE_OPEN_DIALOG: GUID = GUID::from_u128(0xDC1C5A9C_E88A_4DDE_A5A1_60F82A20AEF7);
    const CLSID_FILE_SAVE_DIALOG: GUID = GUID::from_u128(0xC0B4E2F3_BA21_4773_8DBA_335EC946EB8B);
    const IID_IFILE_DIALOG: GUID = GUID::from_u128(0x42F85136_DB7E_439C_85F1_E4075D135FC8);
    const FOS_OVERWRITEPROMPT: u32 = 0x0000_0002;
    const FOS_PICKFOLDERS: u32 = 0x0000_0020;
    const FOS_FORCEFILESYSTEM: u32 = 0x0000_0040;
    const FOS_PATHMUSTEXIST: u32 = 0x0000_0800;
    const SIGDN_FILESYSPATH: u32 = 0x8005_8000;
    const RPC_E_CHANGED_MODE: i32 = 0x8001_0106_u32 as i32;

    #[repr(C)]
    struct ComObj { vtbl: *const *const c_void }

    #[repr(C)]
    struct ComdlgFilterSpec { psz_name: *const u16, psz_spec: *const u16 }

    struct ComDialogGuard { dlg: *mut ComObj, need_uninit: bool }

    impl Drop for ComDialogGuard {
        fn drop(&mut self) {
            unsafe {
                release(self.dlg);
                if self.need_uninit { CoUninitialize(); }
            }
        }
    }

    fn to_wide(s: &str) -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() }

    unsafe fn vtbl_slot<F: Copy>(obj: *mut ComObj, index: usize) -> F {
        let ptr = *(*obj).vtbl.add(index);
        std::mem::transmute_copy(&ptr)
    }

    unsafe fn release(obj: *mut ComObj) {
        if !obj.is_null() {
            let f: unsafe extern "system" fn(*mut ComObj) -> u32 = vtbl_slot(obj, 2);
            f(obj);
        }
    }

    fn filter_for_extension(ext: &str) -> (&'static str, &'static str) {
        match ext {
            "png" => ("PNG Image (*.png)", "*.png"),
            "json" => ("JSON File (*.json)", "*.json"),
            "csv" => ("CSV Spreadsheet (*.csv)", "*.csv"),
            "pine" => ("Pine Script (*.pine)", "*.pine"),
            _ => ("Text File (*.txt)", "*.txt"),
        }
    }

    unsafe fn create_dialog(clsid: &GUID, extra_flags: u32) -> Option<ComDialogGuard> {
        let hr_init = CoInitializeEx(std::ptr::null(), (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32);
        let need_uninit = hr_init >= 0;
        if !need_uninit && hr_init != RPC_E_CHANGED_MODE { return None; }
        let mut raw: *mut c_void = std::ptr::null_mut();
        let hr = CoCreateInstance(clsid, std::ptr::null_mut(), CLSCTX_INPROC_SERVER, &IID_IFILE_DIALOG, &mut raw);
        if hr < 0 || raw.is_null() {
            if need_uninit { CoUninitialize(); }
            return None;
        }
        let guard = ComDialogGuard { dlg: raw as *mut ComObj, need_uninit };
        let get_opts: unsafe extern "system" fn(*mut ComObj, *mut u32) -> i32 = vtbl_slot(guard.dlg, 10);
        let set_opts: unsafe extern "system" fn(*mut ComObj, u32) -> i32 = vtbl_slot(guard.dlg, 9);
        let mut opts: u32 = 0;
        if get_opts(guard.dlg, &mut opts) < 0 || set_opts(guard.dlg, opts | extra_flags) < 0 {
            return None;
        }
        Some(guard)
    }

    unsafe fn set_title(dlg: *mut ComObj, title: &str) {
        let wide = to_wide(title);
        let f: unsafe extern "system" fn(*mut ComObj, *const u16) -> i32 = vtbl_slot(dlg, 17);
        let _ = f(dlg, wide.as_ptr());
    }

    unsafe fn show_and_read_path(dlg: *mut ComObj) -> Option<String> {
        let show: unsafe extern "system" fn(*mut ComObj, *mut c_void) -> i32 = vtbl_slot(dlg, 3);
        if show(dlg, std::ptr::null_mut()) < 0 { return None; }
        let get_result: unsafe extern "system" fn(*mut ComObj, *mut *mut ComObj) -> i32 = vtbl_slot(dlg, 20);
        let mut item: *mut ComObj = std::ptr::null_mut();
        if get_result(dlg, &mut item) < 0 || item.is_null() { return None; }
        let get_name: unsafe extern "system" fn(*mut ComObj, u32, *mut *mut u16) -> i32 = vtbl_slot(item, 5);
        let mut psz: *mut u16 = std::ptr::null_mut();
        let mut selected = None;
        if get_name(item, SIGDN_FILESYSPATH, &mut psz) >= 0 && !psz.is_null() {
            let mut len = 0usize;
            while *psz.add(len) != 0 { len += 1; }
            let raw = String::from_utf16_lossy(std::slice::from_raw_parts(psz, len));
            if !raw.is_empty() { selected = Some(raw); }
            CoTaskMemFree(psz as *const c_void);
        }
        release(item);
        selected
    }

    unsafe fn create_configured_save(default_name: &str) -> Option<ComDialogGuard> {
        let guard = create_dialog(&CLSID_FILE_SAVE_DIALOG, FOS_OVERWRITEPROMPT | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST)?;
        let ext = Path::new(default_name).extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).unwrap_or_default();
        let (label, pattern) = filter_for_extension(&ext);
        let (w_label, w_pat, w_all, w_any) = (to_wide(label), to_wide(pattern), to_wide("All Files (*.*)"), to_wide("*.*"));
        let specs = [
            ComdlgFilterSpec { psz_name: w_label.as_ptr(), psz_spec: w_pat.as_ptr() },
            ComdlgFilterSpec { psz_name: w_all.as_ptr(), psz_spec: w_any.as_ptr() },
        ];
        let set_types: unsafe extern "system" fn(*mut ComObj, u32, *const ComdlgFilterSpec) -> i32 = vtbl_slot(guard.dlg, 4);
        let set_name: unsafe extern "system" fn(*mut ComObj, *const u16) -> i32 = vtbl_slot(guard.dlg, 15);
        let set_ext: unsafe extern "system" fn(*mut ComObj, *const u16) -> i32 = vtbl_slot(guard.dlg, 22);
        let _ = set_types(guard.dlg, specs.len() as u32, specs.as_ptr());
        let w_name = to_wide(default_name);
        let _ = set_name(guard.dlg, w_name.as_ptr());
        set_title(guard.dlg, "Save Export");
        if !ext.is_empty() { let w_ext = to_wide(&ext); let _ = set_ext(guard.dlg, w_ext.as_ptr()); }
        Some(guard)
    }

    pub unsafe fn run_folder_dialog(title: &str) -> Option<String> {
        let guard = create_dialog(&CLSID_FILE_OPEN_DIALOG, FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST)?;
        set_title(guard.dlg, title);
        show_and_read_path(guard.dlg)
    }

    pub unsafe fn run_save_dialog(default_name: &str) -> Option<PathBuf> {
        let guard = create_configured_save(default_name)?;
        show_and_read_path(guard.dlg).map(PathBuf::from)
    }

    #[cfg(test)]
    pub unsafe fn probe_both_dialogs() -> bool {
        create_dialog(&CLSID_FILE_OPEN_DIALOG, FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST).is_some()
            && create_configured_save("tavi_performance_2026_12.png").is_some()
    }
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn instantiates_folder_and_save_dialog_com_objects() {
        let ok = std::thread::spawn(|| unsafe { super::win_com::probe_both_dialogs() }).join().unwrap_or(false);
        assert!(ok);
    }
}
