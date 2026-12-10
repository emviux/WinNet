import { useRef, useState } from 'react';
import {
  Copy,
  Download,
  History,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ConfigurationProfile,
  ProfileSnapshot,
  RoutingBackendType,
  WinNetStoreState,
} from '../types/winnet';
import { compileWfpPolicySnapshot } from '../engine/routingEngine';
import {
  generateHostsFileContent,
  generateMasterPowerShellBundle,
  generateRepairScript,
} from '../engine/scriptGenerator';
import {
  downloadTextFile,
  saveBackupToLocalDisk,
  validateImportedState,
} from '../engine/storage';

interface ProfilesBackupModalProps {
  store: WinNetStoreState;
  activeProfile: ConfigurationProfile;
  onClose: () => void;
  onSelectProfile: (id: string) => void;
  onDuplicateProfile: (name: string) => void;
  onDeleteProfile: (id: string) => void;
  onCreateSnapshot: (reason: string) => void;
  onRestoreSnapshot: (snapshot: ProfileSnapshot) => void;
  onImportState: (next: WinNetStoreState) => void;
  onResetDefaults: () => void;
  onNotify: (msg: string) => void;
}

export function ProfilesBackupModal({
  store,
  activeProfile,
  onClose,
  onSelectProfile,
  onDuplicateProfile,
  onDeleteProfile,
  onCreateSnapshot,
  onRestoreSnapshot,
  onImportState,
  onResetDefaults,
  onNotify,
}: ProfilesBackupModalProps) {
  const [newProfileName, setNewProfileName] = useState('');
  const [snapshotNote, setSnapshotNote] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSaveDiskBackup = async () => {
    const res = await saveBackupToLocalDisk(store);
    onNotify(`Saved local computer backup (${res.filename})`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const result = validateImportedState(parsed);
      if (!result.ok || !result.state) {
        setImportError(result.error || 'Invalid WinNet Control backup file.');
        return;
      }
      onImportState(result.state);
      onNotify(`Restored ${result.state.profiles.length} profile(s) from ${file.name}`);
      onClose();
    } catch {
      setImportError('Unable to parse JSON file. Choose a valid WinNet Control backup.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col border border-[#232E40] bg-[#0F141E]">
        <div className="flex items-center justify-between border-b border-[#232E40] px-6 py-4">
          <div>
            <h3 className="text-base font-semibold text-[#F1F5F9]">
              Local Profiles, Snapshots & Disk Backup
            </h3>
            <p className="text-xs text-[#94A3B8]">
              All data is stored locally on your computer · Zero cloud upload
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[#94A3B8] hover:bg-[#1A2332] hover:text-[#F1F5F9]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5 text-sm">
          {/* Local Disk JSON Backup / Import */}
          <div className="border border-[#232E40] bg-[#141B26] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[#F1F5F9]">
                  Local Computer File Backup (.json)
                </div>
                <div className="mt-0.5 text-xs text-[#94A3B8]">
                  Export or restore all profiles, routes, adapters, firewall rules, and hosts entries.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveDiskBackup}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-3 py-1.5 text-xs font-semibold text-[#0B0F17]"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save to Disk
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-1.5 text-xs font-medium text-[#F1F5F9]"
                >
                  <Upload className="h-3.5 w-3.5 text-[#38BDF8]" />
                  Import .json
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleImportFile}
                  className="hidden"
                />
              </div>
            </div>
            {importError && (
              <div className="mt-3 border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]">
                {importError}
              </div>
            )}
          </div>

          {/* Profiles Switcher & Creator */}
          <div className="space-y-3">
            <div className="text-xs font-semibold text-[#F1F5F9]">Configuration Profiles</div>
            <div className="divide-y divide-[#232E40] border border-[#232E40] bg-[#141B26]">
              {store.profiles.map((p) => {
                const isActive = p.id === activeProfile.id;
                return (
                  <div key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#F1F5F9]">
                        <span>{p.name}</span>
                        {isActive && <span className="text-[#38BDF8]">· Active</span>}
                      </div>
                      <div className="mt-0.5 text-xs text-[#94A3B8]">
                        {p.adapters.length} adapters · {p.appRoutes.length} app routes ·{' '}
                        {p.firewallRules.length} firewall rules
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {!isActive && (
                        <button
                          type="button"
                          onClick={() => onSelectProfile(p.id)}
                          className="rounded border border-[#232E40] bg-[#1A2332] px-2.5 py-1 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50"
                        >
                          Switch
                        </button>
                      )}
                      {store.profiles.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteProfile(p.id)}
                          className="rounded p-1 text-[#94A3B8] hover:text-[#EF4444]"
                          aria-label={`Delete profile ${p.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newProfileName.trim()) return;
                onDuplicateProfile(newProfileName.trim());
                setNewProfileName('');
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={newProfileName}
                onChange={(e) => setNewProfileName(e.target.value)}
                placeholder="New profile name (clones active settings)..."
                className="flex-1 rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5 text-[#38BDF8]" />
                Create Profile
              </button>
            </form>
          </div>

          {/* Rollback Snapshots */}
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#F1F5F9]">
              <History className="h-3.5 w-3.5 text-[#38BDF8]" />
              Recovery Snapshots
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onCreateSnapshot(snapshotNote.trim() || 'Manual checkpoint');
                setSnapshotNote('');
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={snapshotNote}
                onChange={(e) => setSnapshotNote(e.target.value)}
                placeholder="Snapshot note (e.g., Before VPN split-tunnel change)..."
                className="flex-1 rounded-md border border-[#232E40] bg-[#141B26] px-3 py-2 text-xs text-[#F1F5F9]"
              />
              <button
                type="submit"
                className="rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-2 text-xs font-medium text-[#F1F5F9] hover:border-[#38BDF8]/50 whitespace-nowrap"
              >
                Save Checkpoint
              </button>
            </form>

            {store.snapshots.length === 0 ? (
              <div className="border border-[#232E40] bg-[#141B26] px-4 py-4 text-xs text-[#94A3B8]">
                No recovery snapshots saved yet.
              </div>
            ) : (
              <div className="divide-y divide-[#232E40] border border-[#232E40] bg-[#141B26]">
                {store.snapshots.slice(0, 6).map((snap) => (
                  <div key={snap.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                    <div>
                      <div className="font-medium text-[#F1F5F9]">
                        {snap.profileName} · {snap.reason}
                      </div>
                      <div className="font-mono text-[11px] text-[#94A3B8]">
                        {new Date(snap.createdAt).toLocaleString()}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRestoreSnapshot(snap)}
                      className="inline-flex items-center gap-1 rounded border border-[#232E40] bg-[#1A2332] px-2.5 py-1 text-xs text-[#38BDF8] hover:border-[#38BDF8]/50"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-[#232E40] px-6 py-3.5">
          <button
            type="button"
            onClick={onResetDefaults}
            className="text-xs text-[#EF4444] hover:underline"
          >
            Reset to Factory Defaults
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[#232E40] bg-[#1A2332] px-4 py-1.5 text-xs font-medium text-[#F1F5F9]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

interface ExportScriptModalProps {
  profile: ConfigurationProfile;
  backend: RoutingBackendType;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function ExportScriptModal({
  profile,
  backend,
  onClose,
  onNotify,
}: ExportScriptModalProps) {
  const [tab, setTab] = useState<'master-ps1' | 'wfp-json' | 'hosts' | 'repair-bat'>('master-ps1');

  const contentMap = {
    'master-ps1': {
      filename: `winnet-${profile.id}.ps1`,
      body: generateMasterPowerShellBundle(profile),
    },
    'wfp-json': {
      filename: `winnet-wfp-policy-${profile.id}.json`,
      body: JSON.stringify(
        {
          schemaVersion: 2,
          backend,
          profileName: profile.name,
          compiledFilters: compileWfpPolicySnapshot(profile, backend),
          multipath: profile.multipath,
        },
        null,
        2
      ),
    },
    hosts: {
      filename: 'hosts',
      body: generateHostsFileContent(profile.hostEntries),
    },
    'repair-bat': {
      filename: 'winnet-repair.bat',
      body: generateRepairScript(profile.repair, 'bat'),
    },
  };

  const activeOutput = contentMap[tab];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeOutput.body);
      onNotify(`Copied ${activeOutput.filename} to clipboard`);
    } catch {
      onNotify('Copy blocked; use Download instead.');
    }
  };

  const handleDownload = () => {
    downloadTextFile(activeOutput.filename, activeOutput.body);
    onNotify(`Downloaded ${activeOutput.filename}`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]">
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col border border-[#232E40] bg-[#0F141E]">
        <div className="flex items-center justify-between border-b border-[#232E40] px-6 py-4">
          <div>
            <h3 className="text-base font-semibold text-[#F1F5F9]">Export Scripts & Policy Payload</h3>
            <p className="text-xs text-[#94A3B8]">
              Auditable Windows scripts and compiled WFP service payloads for {profile.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[#94A3B8] hover:bg-[#1A2332] hover:text-[#F1F5F9]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232E40] px-6 py-3">
          <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#232E40] bg-[#141B26] p-1">
            {(
              [
                ['master-ps1', 'Master PowerShell (.ps1)'],
                ['wfp-json', 'WFP Policy IPC (.json)'],
                ['hosts', 'Windows hosts'],
                ['repair-bat', 'Repair Batch (.bat)'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  tab === key ? 'bg-[#1A2332] text-[#38BDF8]' : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#232E40] bg-[#1A2332] px-3 py-1.5 text-xs font-medium text-[#F1F5F9]"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#38BDF8] px-3.5 py-1.5 text-xs font-semibold text-[#0B0F17]"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </button>
          </div>
        </div>

        <pre className="flex-1 overflow-auto bg-[#0B0F17] p-5 font-mono text-xs leading-relaxed text-[#F1F5F9]">
          {activeOutput.body}
        </pre>
      </div>
    </div>
  );
}
