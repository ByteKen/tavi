#[cfg(windows)]
use core::ffi::c_void;

#[cfg(windows)]
#[repr(C)]
struct SecurityAttributes {
    n_length: u32,
    lp_security_descriptor: *mut c_void,
    b_inherit_handle: i32,
}

#[cfg(windows)]
#[repr(C)]
struct SidAndAttributes {
    sid: *mut c_void,
    attributes: u32,
}

#[cfg(windows)]
#[repr(C)]
struct TokenUser {
    user: SidAndAttributes,
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn GetCurrentProcess() -> *mut c_void;
    fn CloseHandle(h_object: *mut c_void) -> i32;
    fn LocalFree(h_mem: *mut c_void) -> *mut c_void;
}

#[cfg(windows)]
#[link(name = "advapi32")]
extern "system" {
    fn OpenProcessToken(process_handle: *mut c_void, desired_access: u32, token_handle: *mut *mut c_void) -> i32;
    fn GetTokenInformation(
        token_handle: *mut c_void, token_information_class: u32, token_information: *mut c_void,
        token_information_length: u32, return_length: *mut u32,
    ) -> i32;
    fn ConvertSidToStringSidW(sid: *mut c_void, string_sid: *mut *mut u16) -> i32;
    fn ConvertStringSecurityDescriptorToSecurityDescriptorW(
        string_security_descriptor: *const u16, string_sd_revision: u32,
        security_descriptor: *mut *mut c_void, security_descriptor_size: *mut u32,
    ) -> i32;
}

/// RAII wrapper holding a Windows `SECURITY_ATTRIBUTES` whose DACL grants access only to
/// the current user SID and `SYSTEM`, preventing cross-user or anonymous Named Pipe access.
#[cfg(windows)]
pub struct OwnedPipeSecurityAttributes {
    attrs: SecurityAttributes,
}

#[cfg(windows)]
impl OwnedPipeSecurityAttributes {
    pub fn as_mut_ptr(&mut self) -> *mut c_void {
        (&mut self.attrs as *mut SecurityAttributes).cast::<c_void>()
    }
}

#[cfg(windows)]
impl Drop for OwnedPipeSecurityAttributes {
    fn drop(&mut self) {
        if !self.attrs.lp_security_descriptor.is_null() {
            unsafe { LocalFree(self.attrs.lp_security_descriptor); }
            self.attrs.lp_security_descriptor = core::ptr::null_mut();
        }
    }
}

#[cfg(windows)]
fn current_user_sid_string() -> Result<String, std::io::Error> {
    const TOKEN_QUERY: u32 = 0x0008;
    const TOKEN_USER_CLASS: u32 = 1;
    let mut token: *mut c_void = core::ptr::null_mut();
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    struct HandleGuard(*mut c_void);
    impl Drop for HandleGuard { fn drop(&mut self) { unsafe { CloseHandle(self.0); } } }
    let _guard = HandleGuard(token);

    let mut needed: u32 = 0;
    unsafe { GetTokenInformation(token, TOKEN_USER_CLASS, core::ptr::null_mut(), 0, &mut needed); }
    if needed == 0 { return Err(std::io::Error::last_os_error()); }
    let mut buf = vec![0u8; needed as usize];
    if unsafe { GetTokenInformation(token, TOKEN_USER_CLASS, buf.as_mut_ptr().cast(), needed, &mut needed) } == 0 {
        return Err(std::io::Error::last_os_error());
    }
    let user_sid = unsafe { (*(buf.as_ptr().cast::<TokenUser>())).user.sid };
    let mut wide_ptr: *mut u16 = core::ptr::null_mut();
    if unsafe { ConvertSidToStringSidW(user_sid, &mut wide_ptr) } == 0 || wide_ptr.is_null() {
        return Err(std::io::Error::last_os_error());
    }
    let mut len = 0usize;
    unsafe { while *wide_ptr.add(len) != 0 { len += 1; } }
    let sid = String::from_utf16_lossy(unsafe { core::slice::from_raw_parts(wide_ptr, len) });
    unsafe { LocalFree(wide_ptr.cast()); }
    Ok(sid)
}

#[cfg(windows)]
pub fn current_user_pipe_security_attributes() -> Result<OwnedPipeSecurityAttributes, std::io::Error> {
    const SDDL_REVISION_1: u32 = 1;
    let sid = current_user_sid_string()?;
    let sddl: Vec<u16> = format!("D:P(A;;GA;;;{sid})(A;;GA;;;SY)\0").encode_utf16().collect();
    let mut sd: *mut c_void = core::ptr::null_mut();
    if unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl.as_ptr(), SDDL_REVISION_1, &mut sd, core::ptr::null_mut())
    } == 0 || sd.is_null() {
        return Err(std::io::Error::last_os_error());
    }
    Ok(OwnedPipeSecurityAttributes {
        attrs: SecurityAttributes {
            n_length: core::mem::size_of::<SecurityAttributes>() as u32,
            lp_security_descriptor: sd,
            b_inherit_handle: 0,
        },
    })
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn builds_current_user_pipe_security_descriptor() {
        let mut attrs = current_user_pipe_security_attributes().expect("owner-only DACL");
        assert!(!attrs.as_mut_ptr().is_null());
    }
}
