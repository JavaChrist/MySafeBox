import React, { useRef, useState } from 'react';
import { Download, FileArchive, KeyRound, ShieldCheck } from 'lucide-react';
import { formatShareDate, openShare, type OpenedShare } from '../services/shareApi';
import { buildZipFromUrls, saveBlob, ZipAbortedError, type ZipProgress } from '../services/zipDownload';
import { formatFileSize, getFileIcon } from '../utils/fileHelpers';

interface SharePageProps {
  shareId: string;
}

function baseName(path: string): string {
  return path.split('/').pop() || path;
}

export const SharePage: React.FC<SharePageProps> = ({ shareId }) => {
  const [code, setCode] = useState('');
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [share, setShare] = useState<OpenedShare | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [zipProgress, setZipProgress] = useState<ZipProgress | null>(null);
  const zipAbortRef = useRef<AbortController | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!code.trim()) return;
    setOpening(true);
    setError(null);
    try {
      setShare(await openShare(shareId, code));
    } catch (err) {
      const status = (err as { status?: number }).status;
      setError(err instanceof Error ? err.message : 'Ouverture impossible');
      if (status === 404 || status === 410 || status === 423) setBlocked(true);
    } finally {
      setOpening(false);
    }
  };

  const downloadOne = async (file: OpenedShare['files'][number]) => {
    if (!file.url) return;
    setDownloading(file.name);
    setError(null);
    try {
      const response = await fetch(file.url);
      if (!response.ok) throw new Error();
      saveBlob(await response.blob(), baseName(file.name));
    } catch {
      setError(`Impossible de télécharger « ${baseName(file.name)} ». Le lien a peut-être expiré.`);
    } finally {
      setDownloading(null);
    }
  };

  const downloadAll = async () => {
    if (!share) return;
    const files = share.files.filter((file) => file.available && file.url) as Array<{ name: string; size: number; url: string }>;
    const controller = new AbortController();
    zipAbortRef.current = controller;
    setError(null);
    setZipProgress({ phase: 'listing', filesDone: 0, filesTotal: files.length, bytesDone: 0, bytesTotal: 0 });
    try {
      const blob = await buildZipFromUrls(files, controller.signal, setZipProgress);
      saveBlob(blob, `MySafeBox-partage.zip`);
    } catch (err) {
      if (!(err instanceof ZipAbortedError)) {
        setError(err instanceof Error ? err.message : 'Impossible de préparer le ZIP');
      }
    } finally {
      zipAbortRef.current = null;
      setZipProgress(null);
    }
  };

  const availableCount = share?.files.filter((file) => file.available).length ?? 0;
  const zipPercent = zipProgress && zipProgress.bytesTotal > 0
    ? Math.round((zipProgress.bytesDone / zipProgress.bytesTotal) * 100)
    : 0;

  return (
    <div className="min-h-screen bg-gray-900 flex flex-col items-center px-4 py-10">
      <img src="/MySafeBoxHeader.png" alt="MySafeBox" className="w-16 h-16 mb-3" />
      <h1 className="text-2xl font-bold text-white mb-1">MySafeBox</h1>
      <p className="text-gray-400 mb-8">Documents partagés</p>

      {!share ? (
        <form onSubmit={submit} className="card w-full max-w-md">
          <div className="flex items-center gap-3 mb-3">
            <KeyRound className="w-5 h-5 text-blue-400 shrink-0" />
            <h2 className="text-lg font-semibold text-white">Code d'accès</h2>
          </div>
          <p className="text-sm text-gray-400 mb-4">
            Saisissez le code que la personne qui vous a envoyé ce lien vous a communiqué.
          </p>
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="ABC-123"
            autoComplete="one-time-code"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={12}
            disabled={blocked}
            className="input-standard font-mono text-lg tracking-widest text-center mb-4"
            autoFocus
          />
          {error && <p className="text-sm text-red-400 mb-4">{error}</p>}
          <button type="submit" className="btn-primary w-full disabled:opacity-50" disabled={opening || blocked || !code.trim()}>
            {opening ? 'Vérification...' : 'Ouvrir'}
          </button>
        </form>
      ) : (
        <div className="card w-full max-w-2xl">
          <div className="flex items-start gap-3 mb-4">
            <ShieldCheck className="w-5 h-5 text-green-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-lg font-semibold text-white">
                {share.ownerName
                  ? `${share.ownerName} vous partage ${share.files.length} ${share.files.length > 1 ? 'documents' : 'document'}`
                  : `${share.files.length} ${share.files.length > 1 ? 'documents partagés' : 'document partagé'}`}
              </h2>
              <p className="text-sm text-gray-400">Lien valable jusqu'au {formatShareDate(share.expiresAt)}</p>
            </div>
          </div>

          <div className="space-y-1 mb-4">
            {share.files.map((file) => {
              const { icon: Icon, color } = getFileIcon(file.name);
              return (
                <div key={file.name} className="flex items-center gap-3 p-2 rounded-md hover:bg-gray-700/50">
                  <Icon className={`w-5 h-5 shrink-0 ${color}`} />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-white truncate" title={file.name}>{file.name}</div>
                    <div className="text-xs text-gray-400">
                      {file.available ? formatFileSize(file.size) : 'N\'est plus disponible'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void downloadOne(file)}
                    disabled={!file.available || downloading !== null || zipProgress !== null}
                    className="btn-secondary inline-flex items-center gap-2 disabled:opacity-50"
                  >
                    <Download className="w-4 h-4" />
                    <span className="hidden sm:inline">{downloading === file.name ? 'Téléchargement...' : 'Télécharger'}</span>
                  </button>
                </div>
              );
            })}
          </div>

          {error && <p className="text-sm text-red-400 mb-4">{error}</p>}

          {zipProgress ? (
            <div className="mb-2">
              <p className="text-sm text-gray-300 mb-2">
                {zipProgress.phase === 'saving'
                  ? 'Enregistrement du fichier ZIP...'
                  : `${zipProgress.filesDone} / ${zipProgress.filesTotal} fichier(s)`}
              </p>
              <div className="flex items-center gap-3">
                <div className="h-2 flex-1 bg-gray-700 rounded-full overflow-hidden">
                  <div className="h-full bg-blue-500 transition-[width] duration-200" style={{ width: `${zipProgress.phase === 'saving' ? 100 : zipPercent}%` }} />
                </div>
                <button type="button" className="btn-secondary" onClick={() => zipAbortRef.current?.abort()}>
                  Annuler
                </button>
              </div>
            </div>
          ) : availableCount > 1 && (
            <button
              type="button"
              onClick={() => void downloadAll()}
              disabled={downloading !== null}
              className="btn-primary w-full inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <FileArchive className="w-4 h-4" />
              Tout télécharger (ZIP)
            </button>
          )}
        </div>
      )}

      <p className="text-xs text-gray-500 mt-8 text-center max-w-md">
        Ces documents restent la propriété de la personne qui les partage. Le lien cesse de fonctionner à son
        expiration ou s'il est révoqué.
      </p>
    </div>
  );
};
