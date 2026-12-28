import { X, Laptop, Monitor, Tablet, AlertTriangle } from 'lucide-react';
import { computeSubmissionEndDate, formatBRL, formatDateBR, type DecreeSettings } from '../types';

interface Props {
  open: boolean;
  onClose: () => void;
  settings: DecreeSettings;
}

export function DecreeReferenceModal({ open, onClose, settings }: Props) {
  if (!open) return null;
  const endDate = computeSubmissionEndDate(
    settings.submissionStartDate,
    settings.submissionDeadlineDays
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45"
      role="dialog"
      aria-modal="true"
      aria-labelledby="decree-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 bg-faetec-700 text-white flex items-center justify-between shrink-0">
          <div>
            <h2 id="decree-title" className="text-lg font-bold">
              Decreto Estadual nº 50.585/2026 — Regras Oficiais
            </h2>
            <p className="text-xs text-blue-100 mt-0.5">
              Cota de Compensação de Despesas Tecnológicas · Anexo Único (Especificações Mínimas)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6 text-sm text-slate-700">
          {/* Summary Strip */}
          <div className="grid sm:grid-cols-4 gap-4 pb-5 border-b border-slate-200">
            <div>
              <p className="text-xs text-slate-500">Valor da cota</p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {formatBRL(settings.quotaAmount)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Despesas elegíveis desde</p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {formatDateBR(settings.eligibleStartDate)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Prazo de envio ({settings.submissionDeadlineDays}d)</p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                Até {formatDateBR(endDate)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Prazo recursal (Art. 7º §1º)</p>
              <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                {settings.appealDays} dias corridos
              </p>
            </div>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {/* Tablet */}
            <section className="space-y-2">
              <div className="flex items-center gap-2 text-faetec-700 font-bold text-base">
                <Tablet className="w-5 h-5 shrink-0" />
                <h3>1. Tablet</h3>
              </div>
              <ul className="space-y-1.5 text-xs text-slate-600 leading-relaxed list-disc pl-4">
                <li>Tela sensível ao toque, mín. <strong>10,5&quot;</strong></li>
                <li>Processador mín. <strong>8 núcleos</strong> (em suporte ativo)</li>
                <li>
                  Memória RAM física mín. <strong>{settings.tabletMinRamGb} GB</strong> (memória virtual não é computada)
                </li>
                <li>Armazenamento interno mín. <strong>128 GB</strong></li>
                <li>Wi-Fi 802.11ac+ e Bluetooth 5.0+</li>
                <li>Porta USB-C ou equivalente; microfone e alto-falantes</li>
                <li>Câmera traseira mín. 8 MP e frontal mín. 5 MP</li>
                <li>Bateria mín. 8h de uso ou 7.000 mAh</li>
                <li>Android, iPadOS ou Windows com suporte vigente</li>
                <li>Garantia mínima de <strong>12 meses</strong></li>
              </ul>
            </section>

            {/* Notebook */}
            <section className="space-y-2">
              <div className="flex items-center gap-2 text-faetec-700 font-bold text-base">
                <Laptop className="w-5 h-5 shrink-0" />
                <h3>2. Notebook</h3>
              </div>
              <ul className="space-y-1.5 text-xs text-slate-600 leading-relaxed list-disc pl-4">
                <li>Intel Core i3, AMD Ryzen 3 ou equivalente ativo</li>
                <li>Memória RAM mín. <strong>8 GB</strong></li>
                <li>Armazenamento <strong>SSD mín. 256 GB</strong></li>
                <li>Tela mín. <strong>14&quot; Full HD (1920×1080)</strong></li>
                <li>Wi-Fi 802.11ac+ e Bluetooth integrado</li>
                <li>Mín. 2 USB (1 USB 3.0+), HDMI/DP/USB-C vídeo</li>
                <li>Webcam HD 720p, microfone e alto-falantes</li>
                <li>Teclado ABNT/ABNT2 e touchpad integrado</li>
                <li>Carregador bivolt 110–240V</li>
                <li>Windows, Linux ou ChromeOS vigente · Garantia <strong>12 meses</strong></li>
              </ul>
            </section>

            {/* Desktop */}
            <section className="space-y-2">
              <div className="flex items-center gap-2 text-faetec-700 font-bold text-base">
                <Monitor className="w-5 h-5 shrink-0" />
                <h3>3. Desktop</h3>
              </div>
              <ul className="space-y-1.5 text-xs text-slate-600 leading-relaxed list-disc pl-4">
                <li>Intel Core i3, AMD Ryzen 3 ou equivalente ativo</li>
                <li>Memória RAM mín. <strong>8 GB</strong></li>
                <li>Armazenamento <strong>SSD mín. 256 GB</strong></li>
                <li>Formato Torre, compacto, SFF, mini ou All-in-One</li>
                <li>Ethernet RJ-45 e Wi-Fi 802.11ac+</li>
                <li>Mín. 4 USB (2 USB 3.0+), HDMI/DP/USB-C, áudio</li>
                <li>Monitor LED mín. <strong>21,5&quot; Full HD (1920×1080)</strong></li>
                <li>Teclado ABNT/ABNT2 e mouse óptico</li>
                <li>Windows, Linux ou ChromeOS vigente</li>
                <li>Garantia mínima de <strong>12 meses</strong></li>
              </ul>
            </section>
          </div>

          <div className="border-t border-slate-200 pt-4 flex items-start gap-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-4">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1 leading-relaxed">
              <p className="font-semibold">Atenção às vedações legais (Art. 2º § 2º e Art. 6º § 6º):</p>
              <p>
                A NF-e deve estar obrigatoriamente em nome e CPF do servidor. Não são permitidos celulares, impressoras, periféricos avulsos, softwares ou serviços. É vedado reutilizar a mesma nota fiscal em mais de uma prestação de contas.
              </p>
              <p>
                Valores comprovados acima de {formatBRL(settings.quotaAmount)} quitam integralmente a cota (excedente por conta do servidor). Valores inferiores geram obrigação de restituição da diferença (Art. 7º).
              </p>
            </div>
          </div>
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-faetec-700 text-white text-sm font-medium rounded-lg hover:bg-faetec-800 cursor-pointer"
          >
            Entendi
          </button>
        </div>
      </div>
    </div>
  );
}
