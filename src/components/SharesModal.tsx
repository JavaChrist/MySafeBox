import React, { useCallback, useEffect, useState } from 'react';
import { Link2, RefreshCw } from 'lucide-react';
import {
  formatShareCode, formatShareDate, listShares, revokeShare, shareUrl, type ShareStatus, type ShareSummary
} from '../services/shareApi';
import { CopyButton } from './ShareModal';

interface SharesModalProps {
  onClose: () => void;
}

const STATUS_LABELS: Record<ShareStatus, { label: string; className: string }> = {
  active: { label: 'Actif', className: 'bg-green-500/15 text-green-400' },
  expired: { label: 'Expiré', className: 'bg-gray-600/40 text-gray-400' },
  revoked: { label: 'Révoqué', className: 'bg-gray-600/40 text-gray-400' },
  locked: { label: 'Bloqué (codes incorrects)', className: 'bg-red-500/15 text-red-400' }
};

export const SharesModal: React.FC<SharesModalProps> = ({ onClose }) => {
  const [shares, setShares] = useState<ShareSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setShares(await listShares());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger les partages');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (confirmId) setConfirmId(null);
      else onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmId, onClose]);

  const revoke = async (id: string) => {
    setRevokingId(id);
    setError(null);
    try {
      await revokeShare(id);
      setConfirmId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Révocation impossible');
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="shares-title" className="card max-w-2xl w-full max-h-[85vh] flex flex-col">
        <div className="flex items-center gap-3 mb-4">
          <Link2 className="w-5 h-5 text-blue-400 shrink-0" />
          <h3 id="shares-title" className="text-lg font-semibold text-white flex-1">Mes partages</h3>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="p-2 text-gray-400 hover:text-white rounded disabled:opacity-50"
            title="Actualiser"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {error && <p className="text-sm text-red-400 mb-3">{error}</p>}

        <div className="flex-1 overflow-auto space-y-3 pr-1">
          {shares && shares.length === 0 && (
            <p className="text-sm text-gray-400 py-6 text-center">
              Aucun partage. Sélectionnez des documents puis cliquez sur « Partager ».
            </p>
          )}
          {shares?.map((share) => {
            const status = STATUS_LABELS[share.status];
            const active = share.status === 'active';
            return (
              <div key={share.id} className="rounded-md border border-gray-700 bg-gray-900/40 p-3">
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <span className={`text-xs px-2 py-0.5 rounded-full ${status.className}`}>{status.label}</span>
                  <span className="text-xs text-gray-400">
                    {active ? `Expire le ${formatShareDate(share.expiresAt)}` : `Créé le ${formatShareDate(share.createdAt)}`}
                  </span>
                </div>
                <p className="text-sm text-gray-200 break-words mb-2">
                  {share.files.length <= 3
                    ? share.files.join(', ')
                    : `${share.files.slice(0, 3).join(', ')} et ${share.files.length - 3} autre(s)`}
                </p>
                {active && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm text-gray-300 tracking-widest mr-1">
                      Code {formatShareCode(share.code)}
                    </span>
                    <CopyButton value={shareUrl(share.id)} label="Copier le lien" />
                    <CopyButton value={formatShareCode(share.code)} label="Copier le code" />
                    <div className="flex-1" />
                    {confirmId === share.id ? (
                      <>
                        <span className="text-sm text-gray-300">Couper l'accès ?</span>
                        <button type="button" className="btn-secondary" onClick={() => setConfirmId(null)} disabled={revokingId !== null}>
                          Non
                        </button>
                        <button
                          type="button"
                          className="px-4 py-2 rounded-md bg-red-600 hover:bg-red-700 text-white disabled:opacity-50"
                          onClick={() => void revoke(share.id)}
                          disabled={revokingId !== null}
                        >
                          {revokingId === share.id ? 'Révocation...' : 'Révoquer'}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn-secondary text-red-400 hover:text-red-300"
                        onClick={() => setConfirmId(share.id)}
                      >
                        Révoquer
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex justify-end mt-4">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
};
