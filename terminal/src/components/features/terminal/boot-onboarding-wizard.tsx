import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Loader2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { extractErrorMessage } from '@/lib/bridge/mt5-client';
import { extractChatError } from '@/lib/chat/chat-stream-utils';
import { whisperModelClient } from '@/lib/chat/whisper-model-client';
import { loadAutoBootMt5, saveAutoBootMt5 } from '@/lib/persistence/mt5-accounts-storage';
import { cn } from '@/lib/utils';
import { useDataSourceStore } from '@/stores/data-source-state';
import { useWorkspaceStore } from '@/stores/workspace-state';
import { BootConsentCard } from './boot-consent-card';
import { OnboardingDataSourceStep } from './boot-onboarding-data-step';
import { OnboardingPersonalizeStep, OnboardingVoiceStep } from './boot-onboarding-steps';
import type { DataSourceTestResult, OandaEnvironment } from '@/lib/bridge/data-source-client';
import type { WhisperModelStatus } from '@/lib/chat/whisper-model-client';
import type { OnboardingSourceChoice } from './boot-onboarding-data-step';

const STEPS = [
  { id: 0, label: 'Terms' },
  { id: 1, label: 'Data Source' },
  { id: 2, label: 'Personalize' },
  { id: 3, label: 'Voice AI' },
] as const;

interface BootOnboardingWizardProps {
  previewMode?: boolean;
  onComplete: (choice: OnboardingSourceChoice) => void;
}

export function BootOnboardingWizard({ previewMode = false, onComplete }: BootOnboardingWizardProps) {
  const presets = useDataSourceStore((s) => s.presets);
  const savedConfig = useDataSourceStore((s) => s.config);
  const setActiveSource = useDataSourceStore((s) => s.setActiveSource);
  const saveApiKey = useDataSourceStore((s) => s.saveApiKey);
  const testConnection = useDataSourceStore((s) => s.testConnection);
  const setSymbol = useWorkspaceStore((s) => s.setSymbol);

  const [step, setStep] = useState(0);
  const [selectedSource, setSelectedSource] = useState<OnboardingSourceChoice>('auto');
  const [oandaEnv, setOandaEnv] = useState<OandaEnvironment>(savedConfig.oandaEnv);
  const [autoBootMt5, setAutoBootMt5] = useState<boolean>(() => loadAutoBootMt5());
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<DataSourceTestResult | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);

  const [voiceStatus, setVoiceStatus] = useState<WhisperModelStatus | null>(null);
  const [voiceDownloading, setVoiceDownloading] = useState(false);
  const [voicePercent, setVoicePercent] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void whisperModelClient.getStatus().then((st) => { if (active) setVoiceStatus(st); }).catch(() => {});
    return () => { active = false; };
  }, []);

  const handleTest = async () => {
    setTesting(true); setDataError(null); setTestResult(null);
    try {
      const res = await testConnection(selectedSource, {
        apiKeyOverride: apiKey.trim() || undefined,
        oandaEnv,
      });
      setTestResult(res);
    } catch (err) {
      setDataError(extractErrorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  const handleVoiceDownload = async () => {
    setVoiceError(null); setVoiceDownloading(true); setVoicePercent(0);
    const unsub = await whisperModelClient.subscribeDownloadProgress((p) => setVoicePercent(Math.round(p.percent)));
    try {
      setVoiceStatus(await whisperModelClient.downloadModel());
    } catch (err) {
      const msg = extractChatError(err);
      if (!/cancelled/i.test(msg)) setVoiceError(msg);
    } finally {
      unsub();
      setVoiceDownloading(false);
    }
  };

  const handleFinish = async () => {
    if (previewMode) {
      onComplete(selectedSource);
      return;
    }
    setLaunching(true);
    setDataError(null);
    try {
      const isKeyed = selectedSource === 'twelvedata' || selectedSource === 'oanda' || selectedSource === 'alpaca';
      if (isKeyed && apiKey.trim()) {
        await saveApiKey(selectedSource, apiKey.trim());
      }
      // When a user provides a free API key during onboarding, enable Combined Auto so they get both free crypto + their keyed markets immediately
      const targetMode = isKeyed ? 'auto' : selectedSource;
      await setActiveSource(targetMode, oandaEnv);
      if (selectedSource === 'auto' || selectedSource === 'binance') {
        setSymbol('BTCUSD');
      } else if (selectedSource === 'alpaca') {
        setSymbol('AAPL');
      }
      onComplete(selectedSource);
    } catch (err) {
      setDataError(extractErrorMessage(err));
      setStep(1);
    } finally {
      setLaunching(false);
    }
  };

  return (
    <div
      data-no-drag="true"
      onMouseDown={(e) => e.stopPropagation()}
      className="mt-4 w-full max-w-[548px] rounded-[13px] border border-white/12 bg-black/58 p-4 text-left shadow-[0_24px_64px_rgba(0,0,0,0.68)] backdrop-blur-xl"
    >
      {/* 4-step progress strip */}
      <div className="mb-3.5 flex items-center justify-between border-b border-white/10 pb-2.5">
        <div className="flex items-center gap-1.5">
          {STEPS.map((s) => {
            const done = step > s.id;
            const current = step === s.id;
            return (
              <div key={s.id} className="flex items-center gap-1.5">
                <span
                  className={cn(
                    'flex h-4 w-4 items-center justify-center rounded-full font-num text-[9px] font-semibold transition-colors',
                    done
                      ? 'bg-bull text-black'
                      : current
                        ? 'bg-white text-black'
                        : 'border border-white/20 text-white/45',
                  )}
                >
                  {done ? <Check className="h-2.5 w-2.5 stroke-[3]" /> : s.id + 1}
                </span>
                <span className={cn('text-[10.5px] font-medium transition-colors', current ? 'text-white' : done ? 'text-white/75' : 'text-white/40')}>
                  {s.label}
                </span>
                {s.id < STEPS.length - 1 && <span className="mx-0.5 text-white/20">/</span>}
              </div>
            );
          })}
        </div>
        <span className="font-num text-[9.5px] text-white/40">{step + 1} / {STEPS.length}</span>
      </div>

      {/* Step content */}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={step}
          initial={{ opacity: 0, x: 8 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -8 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        >
          {step === 0 && (
            <BootConsentCard embedded acceptLabel="Accept & Setup Workspace" onAccept={() => setStep(1)} />
          )}

          {step === 1 && (
            <OnboardingDataSourceStep
              presets={presets} selected={selectedSource} oandaEnv={oandaEnv} autoBootMt5={autoBootMt5}
              apiKey={apiKey} showKey={showKey} testing={testing} testResult={testResult} error={dataError}
              onSelect={(next) => { setSelectedSource(next); setTestResult(null); setDataError(null); }}
              onOandaEnvChange={setOandaEnv}
              onToggleAutoBootMt5={() => setAutoBootMt5((v) => { const next = !v; saveAutoBootMt5(next); return next; })}
              onApiKeyChange={setApiKey} onToggleShowKey={() => setShowKey((v) => !v)} onTest={() => void handleTest()}
            />
          )}

          {step === 2 && <OnboardingPersonalizeStep />}

          {step === 3 && (
            <OnboardingVoiceStep
              status={voiceStatus}
              downloading={voiceDownloading}
              percent={voicePercent}
              error={voiceError}
              isNative={whisperModelClient.isNative()}
              onDownload={() => void handleVoiceDownload()}
              onCancel={() => void whisperModelClient.cancelDownload()}
            />
          )}
        </motion.div>
      </AnimatePresence>

      {/* Navigation footer for Steps 2-4 */}
      {step > 0 && (
        <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/10 pt-3">
          <button
            type="button"
            disabled={launching}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="inline-flex h-[32px] items-center gap-1 rounded-[7px] border border-white/15 bg-white/[0.04] px-3 text-[11px] font-medium text-white/80 hover:bg-white/[0.1] hover:text-white cursor-pointer"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>Back</span>
          </button>

          {step < 3 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(3, s + 1))}
              className="inline-flex h-[32px] items-center gap-1.5 rounded-[7px] bg-white px-4 text-[11.5px] font-semibold text-black hover:bg-neutral-100 cursor-pointer"
            >
              <span>Continue</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={launching}
              onClick={() => void handleFinish()}
              className="inline-flex h-[32px] items-center gap-1.5 rounded-[7px] bg-white px-4 text-[11.5px] font-semibold text-black shadow-[0_4px_18px_rgba(255,255,255,0.16)] hover:bg-neutral-100 disabled:opacity-50 cursor-pointer"
            >
              {launching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>{voiceStatus?.installed ? 'Launch Tavi' : 'Skip Voice & Launch Tavi'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
