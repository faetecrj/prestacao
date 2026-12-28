import { ShieldCheck, Laptop, Tablet, Monitor, FileCheck2, Mail, AlertCircle } from 'lucide-react';
import { GoogleSignInButton } from './GoogleSignInButton';

interface Props {
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

export function SignedOutLanding({ onSignIn, isSigningIn, notice }: Props) {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Institutional Panel */}
      <aside className="lg:w-[54%] bg-faetec-700 text-white px-8 py-12 lg:px-16 lg:py-16 flex flex-col justify-between relative overflow-hidden">
        <div
          aria-hidden="true"
          className="absolute inset-0 opacity-10 pointer-events-none"
          style={{
            backgroundImage:
              'radial-gradient(circle at 18% 18%, #ffffff 0%, transparent 45%), radial-gradient(circle at 82% 88%, #60a5fa 0%, transparent 50%)',
          }}
        />

        <div className="relative z-10">
          <div className="flex flex-wrap items-center gap-4 mb-14">
            <div className="bg-white rounded-xl px-3.5 py-2 shadow-sm inline-flex items-center justify-center">
              <img
                src="/assets/aistudio/Faetec-2021_00088532_0_7cafa2af.jpg"
                alt="FAETEC"
                className="w-32 h-9 object-cover object-center"
              />
            </div>
            <span className="font-display font-bold text-lg tracking-tight text-white/95 whitespace-nowrap">
              Cota Tecnológica
            </span>
          </div>

          <p className="text-sm text-blue-100 mb-3 tracking-wide">
            Governo do Estado do Rio de Janeiro · Decreto Estadual nº 50.585/2026
          </p>
          <h1 className="text-3xl lg:text-5xl font-bold leading-tight tracking-tight max-w-xl text-balance mb-6">
            Prestação de contas simples, rápida e auditável.
          </h1>
          <p className="text-base text-blue-100 leading-relaxed max-w-xl mb-12">
            Envie a Nota Fiscal Eletrônica (NF-e) do seu equipamento tecnológico e acompanhe a conferência técnica automatizada conforme o Anexo Único do Decreto.
          </p>

          {/* Compact Rule Reference Strip */}
          <div className="grid sm:grid-cols-3 gap-6 border-t border-white/20 pt-8 max-w-2xl">
            <div>
              <div className="flex items-center gap-2 text-blue-100 text-xs mb-1.5">
                <Laptop className="w-4 h-4 shrink-0" />
                <span>Notebook</span>
              </div>
              <p className="text-sm font-medium text-white">
                i3 / Ryzen 3 · 8 GB RAM · SSD 256 GB · Tela 14&quot; FHD
              </p>
            </div>
            <div>
              <div className="flex items-center gap-2 text-blue-100 text-xs mb-1.5">
                <Monitor className="w-4 h-4 shrink-0" />
                <span>Desktop</span>
              </div>
              <p className="text-sm font-medium text-white">
                i3 / Ryzen 3 · 8 GB RAM · SSD 256 GB · Monitor 21,5&quot; FHD
              </p>
            </div>
            <div>
              <div className="flex items-center gap-2 text-blue-100 text-xs mb-1.5">
                <Tablet className="w-4 h-4 shrink-0" />
                <span>Tablet (Oficial)</span>
              </div>
              <p className="text-sm font-medium text-white">
                10,5&quot; · 8 núcleos · 6 GB RAM física · 128 GB
              </p>
            </div>
          </div>
        </div>

        <div className="relative z-10 mt-12 pt-6 border-t border-white/15 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-blue-100">
          <span>Cota única: R$ 5.000,00</span>
          <span aria-hidden="true">·</span>
          <span>Garantia mínima: 12 meses</span>
          <span aria-hidden="true">·</span>
          <span>Despesas elegíveis a partir de 01/01/2026</span>
        </div>
      </aside>

      {/* Right Authentication Panel */}
      <main className="flex-1 flex items-center justify-center p-8 lg:p-16 bg-white">
        <div className="w-full max-w-md">
          <div className="mb-8">
            <h2 className="text-2xl font-bold text-slate-900 tracking-tight mb-2">
              Acesso institucional
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Entre com sua conta Google institucional vinculada ao domínio{' '}
              <span className="font-mono font-medium text-slate-900">*.faetec.rj.gov.br</span>.
              Seu cadastro é criado automaticamente no primeiro acesso.
            </p>
          </div>

          {notice && (
            <div
              role="alert"
              className="mb-6 flex items-start gap-3 p-4 rounded-lg border border-red-200 bg-red-50 text-red-800 text-sm"
            >
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-red-600" />
              <span>{notice}</span>
            </div>
          )}

          <GoogleSignInButton
            onClick={onSignIn}
            disabled={isSigningIn}
            label={isSigningIn ? 'Autenticando...' : 'Entrar com Google'}
            fullWidth
          />

          <div className="mt-8 space-y-4 border-t border-slate-200 pt-6">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-faetec-700 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-slate-900">Acesso restrito ao domínio FAETEC</p>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Contas pessoais (ex.: @gmail.com) são bloqueadas automaticamente por política de segurança.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <FileCheck2 className="w-5 h-5 text-faetec-700 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-slate-900">Conferência automatizada de NF-e</p>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Envie foto ou PDF da Nota Fiscal e receba verificação imediata das regras do Decreto nº 50.585/2026.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <Mail className="w-5 h-5 text-faetec-700 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-slate-900">Integração com Gmail</p>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Usado exclusivamente por administradores e analistas, mediante confirmação, para enviar notificações oficiais de irregularidades e pendências.
                </p>
              </div>
            </div>
          </div>

          <p className="mt-8 text-xs text-slate-400">
            Fundação de Apoio à Escola Técnica — FAETEC / SECTI · Rio de Janeiro
          </p>
        </div>
      </main>
    </div>
  );
}
