import { useState, useEffect } from 'react';
import { Mail, X, Send, AlertCircle } from 'lucide-react';

export interface EmailDraft {
  recipientId: string;
  recipientName: string;
  recipientEmail: string;
  subject: string;
  body: string;
  kindLabel: string;
}

interface Props {
  open: boolean;
  draft: EmailDraft | null;
  sending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (subject: string, body: string) => void;
}

export function EmailConfirmModal({
  open,
  draft,
  sending,
  error,
  onCancel,
  onConfirm,
}: Props) {
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');

  useEffect(() => {
    if (draft) {
      setSubject(draft.subject);
      setBody(draft.body);
    }
  }, [draft]);

  if (!open || !draft) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="email-confirm-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <Mail className="w-5 h-5 text-faetec-700 shrink-0" />
            <div>
              <h2 id="email-confirm-title" className="text-base font-bold text-slate-900">
                Confirmar envio via Gmail
              </h2>
              <p className="text-xs text-slate-500">{draft.kindLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={sending}
            aria-label="Cancelar"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-4">
          <div className="text-sm bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
            <span className="text-slate-500">Destinatário: </span>
            <span className="font-semibold text-slate-900">{draft.recipientName}</span>{' '}
            <span className="font-mono text-xs text-slate-600">({draft.recipientEmail})</span>
          </div>

          {error && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-red-200 bg-red-50 text-red-800 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label htmlFor="gmail-subject" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Assunto
            </label>
            <input
              id="gmail-subject"
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              maxLength={200}
              disabled={sending}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:border-faetec-700"
            />
          </div>

          <div>
            <label htmlFor="gmail-body" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Mensagem detalhada (será enviada pelo seu Gmail institucional e registrada no portal)
            </label>
            <textarea
              id="gmail-body"
              rows={9}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={2400}
              disabled={sending}
              className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 leading-relaxed focus:outline-none focus:border-faetec-700 font-sans"
            />
          </div>

          <p className="text-xs text-slate-500">
            Ao confirmar, o e-mail será disparado diretamente pela sua conta Google conectada e ficará registrado no histórico de auditoria.
          </p>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            disabled={sending}
            className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => onConfirm(subject.trim(), body.trim())}
            disabled={sending || !subject.trim() || !body.trim()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-faetec-700 text-white text-sm font-semibold hover:bg-faetec-800 cursor-pointer disabled:opacity-60"
          >
            <Send className="w-4 h-4" />
            <span>{sending ? 'Enviando...' : 'Confirmar e Enviar'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
