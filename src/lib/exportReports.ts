import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  CATEGORY_LABELS,
  ROLE_LABELS,
  STATUS_LABELS,
  computeUserPortfolioSummary,
  formatBRL,
  formatDateBR,
  formatDateTimeBR,
  type AccessLog,
  type AuditLog,
  type Submission,
  type SubmissionPortfolioBreakdown,
  type UserPortfolioSummary,
  type UserProfile,
} from '../types';

export interface ExportBundle {
  users: UserProfile[];
  submissions: Submission[];
  auditLogs: AuditLog[];
  accessLogs: AccessLog[];
  generatedBy: string;
}

export interface ProcessesExportBundle {
  users: UserProfile[];
  submissions: Submission[];
  generatedBy: string;
}

const FAETEC_LOGO_PATH = '/assets/aistudio/Faetec-2021_00088532_0_7cafa2af.jpg';
let cachedLogoDataUrl: string | null = null;

async function loadFaetecLogoDataUrl(): Promise<string | null> {
  if (cachedLogoDataUrl) return cachedLogoDataUrl;
  try {
    const res = await fetch(FAETEC_LOGO_PATH);
    if (!res.ok) return null;
    const blob = await res.blob();
    const rawDataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    if (!rawDataUrl) return null;

    // Trim top/bottom white margins of the official 800x450 logo so it sits cleanly in report headers
    const cropped = await new Promise<string>((resolve) => {
      const img = new Image();
      img.onload = () => {
        const cropY = Math.round(img.height * 0.28);
        const cropH = Math.max(1, Math.round(img.height * 0.44));
        const cropX = Math.round(img.width * 0.08);
        const cropW = Math.max(1, Math.round(img.width * 0.84));
        const canvas = document.createElement('canvas');
        canvas.width = cropW;
        canvas.height = cropH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cropW, cropH);
        ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
        resolve(canvas.toDataURL('image/jpeg', 0.92));
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    });

    cachedLogoDataUrl = cropped;
    return cropped;
  } catch {
    return null;
  }
}

function drawHeaderLogo(
  doc: jsPDF,
  logoDataUrl: string | null,
  x: number,
  y: number,
  boxW: number,
  boxH: number
): number {
  if (!logoDataUrl) return x;
  try {
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, y, boxW, boxH, 1.5, 1.5, 'F');
    const padX = 2;
    const padY = 1.5;
    const innerW = boxW - padX * 2;
    const innerH = boxH - padY * 2;
    const props = doc.getImageProperties(logoDataUrl);
    const ratio = Math.min(innerW / props.width, innerH / props.height);
    const rw = props.width * ratio;
    const rh = props.height * ratio;
    const ix = x + (boxW - rw) / 2;
    const iy = y + (boxH - rh) / 2;
    doc.addImage(logoDataUrl, detectJsPdfImageFormat(logoDataUrl), ix, iy, rw, rh);
    return x + boxW + 5;
  } catch {
    return x;
  }
}

function getFileStamp(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function buildPortfolioIndex(submissions: Submission[], quotaAmount = 5000): {
  portfolios: Map<string, UserPortfolioSummary>;
  bySubId: Map<string, SubmissionPortfolioBreakdown>;
} {
  const grouped = new Map<string, Submission[]>();
  for (const s of submissions) {
    const list = grouped.get(s.userId) || [];
    list.push(s);
    grouped.set(s.userId, list);
  }
  const portfolios = new Map<string, UserPortfolioSummary>();
  const bySubId = new Map<string, SubmissionPortfolioBreakdown>();
  for (const [uid, list] of grouped.entries()) {
    const summary = computeUserPortfolioSummary(list, quotaAmount);
    portfolios.set(uid, summary);
    for (const entry of summary.perSubmission) {
      bySubId.set(entry.submission.id, entry);
    }
  }
  return { portfolios, bySubId };
}

export function exportProcessesReportExcel(bundle: ProcessesExportBundle): void {
  const wb = XLSX.utils.book_new();
  const { portfolios, bySubId } = buildPortfolioIndex(bundle.submissions);

  const totalUsers = bundle.users.length;
  const submittedCount = portfolios.size;
  const pendingCount = bundle.users.filter(
    (u) =>
      !portfolios.has(u.uid) &&
      (u.submissionStatus === 'nao_enviado' || u.submissionStatus === 'pendente')
  ).length;
  let regularCount = 0;
  let irregularCount = 0;
  let totalApproved = 0;
  for (const p of portfolios.values()) {
    if (p.combinedStatus === 'regular') {
      regularCount += 1;
      totalApproved += p.reimbursementAmount;
    } else if (p.combinedStatus === 'irregular' || p.combinedStatus === 'recurso') {
      irregularCount += 1;
    }
  }

  const rows: Array<Array<string | number>> = [
    ['FAETEC · COTA TECNOLÓGICA — RELATÓRIO DE PROCESSOS'],
    ['Fundamento Legal', 'Decreto Estadual nº 50.585 de 18/12/2026'],
    ['Gerado em', formatDateTimeBR(new Date())],
    ['Responsável pela extração', bundle.generatedBy],
    [],
    [
      'Total Servidores',
      'Prestaram Contas',
      'Pendentes',
      'Regulares',
      'Irregulares / Recurso',
      'Total Atestado (Regulares)',
    ],
    [
      totalUsers,
      submittedCount,
      pendingCount,
      regularCount,
      irregularCount,
      formatBRL(totalApproved),
    ],
    [],
    [
      'Protocolo',
      'Servidor',
      'CPF',
      'E-mail',
      'Unidade',
      'NF-e',
      'Emissão',
      'Valor (R$)',
      'Atestado (R$)',
      'Status',
      'Obs. / Erros',
    ],
  ];

  if (bundle.submissions.length === 0) {
    rows.push(['—', 'Nenhuma prestação registrada até o momento.', '', '', '', '', '', '', '', '', '']);
  } else {
    for (const s of bundle.submissions) {
      const breakdown = bySubId.get(s.id);
      const effStatus = breakdown?.effectiveStatus ?? s.status;
      const effEligible = breakdown?.effectiveEligibleAmount ?? s.reimbursementAmount;
      rows.push([
        s.protocol,
        s.userName,
        s.userCpf || s.buyerCpfOnInvoice || '',
        s.userEmail,
        s.domainUnit,
        s.invoiceNumber,
        formatDateBR(s.issueDate),
        Number(s.totalAmount || 0).toFixed(2),
        Number(effEligible || 0).toFixed(2),
        STATUS_LABELS[effStatus],
        s.manualOverride
          ? `Override: ${s.overrideReason}`
          : breakdown?.hasBlockedPeripherals
            ? 'Aguardando NF-e de Desktop elegível'
            : breakdown?.hasUnlockedPeripherals && effStatus === 'regular'
              ? 'Periférico liberado com Desktop'
              : s.aiAnalysis?.issues?.[0] || 'Conforme',
      ]);
    }
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 16 },
    { wch: 28 },
    { wch: 17 },
    { wch: 32 },
    { wch: 14 },
    { wch: 14 },
    { wch: 13 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 42 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Processos');
  XLSX.writeFile(wb, `processos-cota-tecnologica-faetec-${getFileStamp()}.xlsx`);
}

export async function exportProcessesReportPdf(bundle: ProcessesExportBundle): Promise<void> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const logoDataUrl = await loadFaetecLogoDataUrl();

  // Header band with official FAETEC logo
  doc.setFillColor(11, 78, 162);
  doc.rect(0, 0, pageWidth, 24, 'F');
  const textX = drawHeaderLogo(doc, logoDataUrl, 14, 5, 34, 14);
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('FAETEC · COTA TECNOLÓGICA — TODOS OS PROCESSOS', textX, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    `Decreto Estadual nº 50.585/2026  |  Gerado em ${formatDateTimeBR(new Date())}  |  Por: ${bundle.generatedBy}`,
    textX,
    18
  );

  // KPIs (consolidated per user portfolio so multiple NF-es cap correctly at quota)
  const { portfolios, bySubId } = buildPortfolioIndex(bundle.submissions);
  const totalUsers = bundle.users.length;
  const submitted = portfolios.size;
  const pending = bundle.users.filter(
    (u) =>
      !portfolios.has(u.uid) &&
      (u.submissionStatus === 'nao_enviado' || u.submissionStatus === 'pendente')
  ).length;
  let regular = 0;
  let irregular = 0;
  let totalApproved = 0;
  for (const p of portfolios.values()) {
    if (p.combinedStatus === 'regular') {
      regular += 1;
      totalApproved += p.reimbursementAmount;
    } else if (p.combinedStatus === 'irregular' || p.combinedStatus === 'recurso') {
      irregular += 1;
    }
  }

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Resumo Consolidado', 14, 34);

  autoTable(doc, {
    startY: 37,
    head: [[
      'Total Servidores',
      'Prestaram Contas',
      'Pendentes',
      'Regulares',
      'Irregulares / Recurso',
      'Total Atestado (Regulares)',
    ]],
    body: [[
      String(totalUsers),
      String(submitted),
      String(pending),
      String(regular),
      String(irregular),
      formatBRL(totalApproved),
    ]],
    theme: 'grid',
    headStyles: { fillColor: [9, 62, 130], textColor: 255, fontSize: 9 },
    bodyStyles: { fontSize: 10, fontStyle: 'bold', halign: 'center' },
    margin: { left: 14, right: 14 },
  });

  // Page 1 table ONLY (including CPF) — no audit history, no Minha Prestação, no NF-e pages
  const afterKpiY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 58;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Prestações de Contas Registradas', 14, afterKpiY + 10);

  autoTable(doc, {
    startY: afterKpiY + 13,
    head: [[
      'Protocolo',
      'Servidor',
      'CPF',
      'E-mail',
      'Unidade',
      'NF-e',
      'Emissão',
      'Valor (R$)',
      'Atestado',
      'Status',
      'Obs. / Erros',
    ]],
    body: bundle.submissions.length
      ? bundle.submissions.map((s) => {
          const breakdown = bySubId.get(s.id);
          const effStatus = breakdown?.effectiveStatus ?? s.status;
          const effEligible = breakdown?.effectiveEligibleAmount ?? s.reimbursementAmount;
          return [
            s.protocol,
            s.userName,
            s.userCpf || s.buyerCpfOnInvoice || '—',
            s.userEmail,
            s.domainUnit,
            s.invoiceNumber,
            formatDateBR(s.issueDate),
            formatBRL(s.totalAmount),
            formatBRL(effEligible),
            STATUS_LABELS[effStatus],
            s.manualOverride
              ? `Override: ${s.overrideReason}`.slice(0, 80)
              : breakdown?.hasBlockedPeripherals
                ? 'Aguardando NF-e de Desktop elegível'
                : breakdown?.hasUnlockedPeripherals && effStatus === 'regular'
                  ? 'Periférico liberado com Desktop'
                  : (s.aiAnalysis?.issues?.[0] || 'Conforme').slice(0, 80),
          ];
        })
      : [['—', 'Nenhuma prestação registrada até o momento.', '', '', '', '', '', '', '', '', '']],
    theme: 'striped',
    headStyles: { fillColor: [11, 78, 162], textColor: 255, fontSize: 7.5 },
    bodyStyles: { fontSize: 7, textColor: [30, 41, 59] },
    columnStyles: {
      2: { cellWidth: 25 },
      7: { halign: 'right' },
      8: { halign: 'right' },
    },
    margin: { left: 14, right: 14 },
  });

  doc.save(`processos-cota-tecnologica-faetec-${getFileStamp()}.pdf`);
}

export function exportFullReportExcel(bundle: ExportBundle): void {
  const wb = XLSX.utils.book_new();

  const totalUsers = bundle.users.length;
  const submittedCount = bundle.submissions.length;
  const pendingUsers = bundle.users.filter((u) => u.submissionStatus === 'nao_enviado' || u.submissionStatus === 'pendente');
  const regularCount = bundle.submissions.filter((s) => s.status === 'regular').length;
  const irregularList = bundle.submissions.filter((s) => s.status === 'irregular' || s.status === 'recurso');
  const totalReimbursed = bundle.submissions
    .filter((s) => s.status === 'regular')
    .reduce((sum, s) => sum + (s.reimbursementAmount || 0), 0);
  const totalRefundDue = bundle.submissions.reduce((sum, s) => sum + (s.refundDue || 0), 0);

  // Sheet 1: Resumo Executivo
  const summaryRows = [
    ['RELATÓRIO GERENCIAL — COTA TECNOLÓGICA FAETEC'],
    ['Fundamento Legal', 'Decreto Estadual nº 50.585 de 18/12/2026'],
    ['Gerado em', formatDateTimeBR(new Date())],
    ['Responsável pela extração', bundle.generatedBy],
    [],
    ['Indicador', 'Quantidade / Valor'],
    ['Total de servidores cadastrados', totalUsers],
    ['Prestaram contas (envios registrados)', submittedCount],
    ['Pendentes (sem envio)', pendingUsers.length],
    ['Prestações regulares', regularCount],
    ['Prestações irregulares / em recurso', irregularList.length],
    ['Total atestado (regulares)', formatBRL(totalReimbursed)],
    ['Diferença preliminar a restituir', formatBRL(totalRefundDue)],
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
  wsSummary['!cols'] = [{ wch: 40 }, { wch: 36 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Resumo');

  // Sheet 2: Prestações de Contas
  const subRows = bundle.submissions.map((s) => ({
    Protocolo: s.protocol,
    Servidor: s.userName,
    'E-mail': s.userEmail,
    Unidade: s.domainUnit,
    CPF: s.userCpf || s.buyerCpfOnInvoice || '',
    Matrícula: s.userMatricula || '',
    Status: STATUS_LABELS[s.status],
    'NF-e': s.invoiceNumber,
    'Chave NF-e': s.invoiceAccessKey,
    Emitente: s.issuerName,
    'Data Emissão': formatDateBR(s.issueDate),
    'Valor Total (R$)': Number(s.totalAmount || 0).toFixed(2),
    'Valor Atestado (R$)': Number(s.reimbursementAmount || 0).toFixed(2),
    'A Restituir (R$)': Number(s.refundDue || 0).toFixed(2),
    'Override Manual': s.manualOverride ? 'Sim' : 'Não',
    Justificativa: s.overrideReason || '',
    'Erros IA': (s.aiAnalysis?.issues || []).join(' | '),
    'Última Notificação': s.notifiedAt ? formatDateTimeBR(s.notifiedAt) : '—',
    'Prazo Recurso': s.appealDeadline ? formatDateBR(s.appealDeadline) : '—',
  }));
  const wsSubs = XLSX.utils.json_to_sheet(subRows.length ? subRows : [{ Aviso: 'Sem prestações registradas.' }]);
  XLSX.utils.book_append_sheet(wb, wsSubs, 'Prestacoes');

  // Sheet 3: Irregulares e Recursos
  const irrRows = irregularList.map((s) => ({
    Protocolo: s.protocol,
    Servidor: s.userName,
    'E-mail': s.userEmail,
    Unidade: s.domainUnit,
    Status: STATUS_LABELS[s.status],
    'NF-e': s.invoiceNumber,
    'Valor Total (R$)': Number(s.totalAmount || 0).toFixed(2),
    'Erros Identificados': (s.aiAnalysis?.issues || []).join(' | '),
    'Avisos Enviados': s.notifiedCount || 0,
    'Prazo Recurso (10d)': s.appealDeadline ? formatDateBR(s.appealDeadline) : '—',
    'Observações do Recurso': s.appealNotes || '',
  }));
  const wsIrr = XLSX.utils.json_to_sheet(irrRows.length ? irrRows : [{ Aviso: 'Nenhuma irregularidade pendente.' }]);
  XLSX.utils.book_append_sheet(wb, wsIrr, 'Irregulares');

  // Sheet 4: Pendentes
  const pendRows = pendingUsers.map((u) => ({
    Servidor: u.displayName,
    'E-mail': u.email,
    Unidade: u.domainUnit,
    Perfil: ROLE_LABELS[u.role],
    Situação: STATUS_LABELS[u.submissionStatus],
    'Último Acesso': formatDateTimeBR(u.lastLoginAt),
    'Total de Acessos': u.loginCount || 0,
  }));
  const wsPend = XLSX.utils.json_to_sheet(pendRows.length ? pendRows : [{ Aviso: 'Todos os servidores cadastrados enviaram prestação.' }]);
  XLSX.utils.book_append_sheet(wb, wsPend, 'Pendentes');

  // Sheet 5: Usuários e Permissões
  const userRows = bundle.users.map((u) => ({
    Nome: u.displayName,
    'E-mail': u.email,
    Unidade: u.domainUnit,
    CPF: u.cpf || '',
    Matrícula: u.matricula || '',
    Nível: ROLE_LABELS[u.role],
    Status: STATUS_LABELS[u.submissionStatus],
    'Primeiro Acesso': formatDateTimeBR(u.firstLoginAt),
    'Último Acesso': formatDateTimeBR(u.lastLoginAt),
    Logins: u.loginCount || 0,
  }));
  const wsUsers = XLSX.utils.json_to_sheet(userRows.length ? userRows : [{ Aviso: 'Sem usuários.' }]);
  XLSX.utils.book_append_sheet(wb, wsUsers, 'Usuarios');

  // Sheet 6: Auditoria
  const audRows = bundle.auditLogs.map((a) => ({
    'Data/Hora': formatDateTimeBR(a.createdAt),
    Responsável: a.actorEmail,
    Perfil: ROLE_LABELS[a.actorRole],
    Ação: a.actionType,
    Alvo: a.targetLabel,
    'Estado Anterior': a.previousState,
    'Novo Estado': a.newState,
    Justificativa: a.justification,
  }));
  const wsAud = XLSX.utils.json_to_sheet(audRows.length ? audRows : [{ Aviso: 'Sem registros de auditoria.' }]);
  XLSX.utils.book_append_sheet(wb, wsAud, 'Auditoria');

  // Sheet 7: Relatório de Acessos
  const accRows = bundle.accessLogs.map((l) => ({
    'Data/Hora': formatDateTimeBR(l.accessedAt),
    Servidor: l.displayName,
    'E-mail': l.email,
    Unidade: l.domainUnit,
    Perfil: ROLE_LABELS[l.role],
  }));
  const wsAcc = XLSX.utils.json_to_sheet(accRows.length ? accRows : [{ Aviso: 'Sem logs de acesso.' }]);
  XLSX.utils.book_append_sheet(wb, wsAcc, 'Acessos');

  XLSX.writeFile(wb, `cota-tecnologica-faetec-${getFileStamp()}.xlsx`);
}

export async function exportFullReportPdf(bundle: ExportBundle): Promise<void> {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const logoDataUrl = await loadFaetecLogoDataUrl();

  // Header band
  doc.setFillColor(11, 78, 162);
  doc.rect(0, 0, pageWidth, 24, 'F');
  const textX = drawHeaderLogo(doc, logoDataUrl, 14, 5, 34, 14);
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('FAETEC · COTA TECNOLÓGICA — RELATÓRIO GERENCIAL', textX, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    `Decreto Estadual nº 50.585/2026  |  Gerado em ${formatDateTimeBR(new Date())}  |  Por: ${bundle.generatedBy}`,
    textX,
    18
  );

  // KPIs
  const totalUsers = bundle.users.length;
  const submitted = bundle.submissions.length;
  const pending = bundle.users.filter((u) => u.submissionStatus === 'nao_enviado' || u.submissionStatus === 'pendente').length;
  const regular = bundle.submissions.filter((s) => s.status === 'regular').length;
  const irregular = bundle.submissions.filter((s) => s.status === 'irregular' || s.status === 'recurso').length;
  const totalApproved = bundle.submissions
    .filter((s) => s.status === 'regular')
    .reduce((sum, s) => sum + (s.reimbursementAmount || 0), 0);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Resumo Consolidado', 14, 34);

  autoTable(doc, {
    startY: 37,
    head: [[
      'Total Servidores',
      'Prestaram Contas',
      'Pendentes',
      'Regulares',
      'Irregulares / Recurso',
      'Total Atestado (Regulares)',
    ]],
    body: [[
      String(totalUsers),
      String(submitted),
      String(pending),
      String(regular),
      String(irregular),
      formatBRL(totalApproved),
    ]],
    theme: 'grid',
    headStyles: { fillColor: [9, 62, 130], textColor: 255, fontSize: 9 },
    bodyStyles: { fontSize: 10, fontStyle: 'bold', halign: 'center' },
    margin: { left: 14, right: 14 },
  });

  // Submissions table
  const afterKpiY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 58;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Prestações de Contas Registradas', 14, afterKpiY + 10);

  autoTable(doc, {
    startY: afterKpiY + 13,
    head: [[
      'Protocolo',
      'Servidor',
      'E-mail',
      'Unidade',
      'NF-e',
      'Emissão',
      'Valor (R$)',
      'Atestado',
      'Status',
      'Obs. / Erros',
    ]],
    body: bundle.submissions.length
      ? bundle.submissions.map((s) => [
          s.protocol,
          s.userName,
          s.userEmail,
          s.domainUnit,
          s.invoiceNumber,
          formatDateBR(s.issueDate),
          formatBRL(s.totalAmount),
          formatBRL(s.reimbursementAmount),
          STATUS_LABELS[s.status],
          s.manualOverride
            ? `Override: ${s.overrideReason}`.slice(0, 80)
            : (s.aiAnalysis?.issues?.[0] || 'Conforme').slice(0, 80),
        ])
      : [['—', 'Nenhuma prestação registrada até o momento.', '', '', '', '', '', '', '', '']],
    theme: 'striped',
    headStyles: { fillColor: [11, 78, 162], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 7.5, textColor: [30, 41, 59] },
    columnStyles: {
      6: { halign: 'right' },
      7: { halign: 'right' },
    },
    margin: { left: 14, right: 14 },
  });

  // Second page: Audit summary
  if (bundle.auditLogs.length > 0) {
    doc.addPage();
    doc.setFillColor(11, 78, 162);
    doc.rect(0, 0, pageWidth, 16, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('HISTÓRICO DE AUDITORIA E ALTERAÇÕES', 14, 10.5);

    autoTable(doc, {
      startY: 22,
      head: [['Data/Hora', 'Responsável', 'Ação', 'Alvo', 'De → Para', 'Justificativa']],
      body: bundle.auditLogs.slice(0, 100).map((a) => [
        formatDateTimeBR(a.createdAt),
        a.actorEmail,
        a.actionType,
        a.targetLabel,
        `${a.previousState} → ${a.newState}`,
        (a.justification || '—').slice(0, 90),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [9, 62, 130], textColor: 255, fontSize: 8 },
      bodyStyles: { fontSize: 7.2, textColor: [30, 41, 59] },
      margin: { left: 14, right: 14 },
    });
  }

  // Append "Minha Prestação" & stored invoice pages for each submission (up to 30)
  bundle.submissions.slice(0, 30).forEach((sub) => {
    appendSubmissionDetailAndInvoicePages(
      doc,
      sub,
      sub.previewThumbnail || undefined,
      true,
      logoDataUrl
    );
  });

  doc.save(`cota-tecnologica-faetec-${getFileStamp()}.pdf`);
}

function detectJsPdfImageFormat(dataUrl: string): 'JPEG' | 'PNG' | 'WEBP' {
  if (dataUrl.startsWith('data:image/png')) return 'PNG';
  if (dataUrl.startsWith('data:image/webp')) return 'WEBP';
  return 'JPEG';
}

function sanitizeCpfForPath(cpf: string): string {
  const digits = (cpf || '').replace(/\D/g, '');
  return digits.length >= 11 ? digits.slice(0, 11) : digits || 'sem_cpf';
}

function appendSubmissionDetailAndInvoicePages(
  doc: jsPDF,
  sub: Submission,
  invoiceDataUrl?: string,
  addFirstPage = false,
  logoDataUrl: string | null = null
): void {
  if (addFirstPage) {
    doc.addPage();
  }
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;

  // Header band
  doc.setFillColor(11, 78, 162);
  doc.rect(0, 0, pageWidth, 24, 'F');
  const textX = drawHeaderLogo(doc, logoDataUrl, margin, 5, 32, 14);
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('MINHA PRESTAÇÃO DE CONTAS — COTA TECNOLÓGICA FAETEC', textX, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.text(
    `Decreto Estadual nº 50.585/2026  |  Protocolo: ${sub.protocol}  |  Situação: ${STATUS_LABELS[sub.status]}`,
    textX,
    18
  );

  // Server & Invoice Metadata table
  autoTable(doc, {
    startY: 30,
    head: [['Dados do Servidor', 'Informações da Nota Fiscal (NF-e)']],
    body: [
      [
        `Nome: ${sub.userName}\nE-mail: ${sub.userEmail}\nUnidade: ${sub.domainUnit}\nCPF: ${sub.userCpf || '—'}  |  Matrícula: ${sub.userMatricula || '—'}`,
        `Emitente: ${sub.issuerName || '—'} (${sub.issuerCnpj || '—'})\nNF-e: ${sub.invoiceNumber || 'S/N'}  |  Emissão: ${formatDateBR(sub.issueDate)}\nChave: ${sub.invoiceAccessKey || 'Não identificada'}\nDestinatário: ${sub.buyerNameOnInvoice || '—'} (${sub.buyerCpfOnInvoice || '—'})`,
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [9, 62, 130], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 3 },
    margin: { left: margin, right: margin },
  });

  let y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 60) + 6;

  // Financial Strip
  autoTable(doc, {
    startY: y,
    head: [['Valor na NF-e', 'Valor Elegível', 'Compensado (Cota)', 'Diferença a Restituir']],
    body: [[
      formatBRL(sub.totalAmount),
      formatBRL(sub.eligibleAmount),
      formatBRL(sub.reimbursementAmount),
      formatBRL(sub.refundDue),
    ]],
    theme: 'grid',
    headStyles: { fillColor: [11, 78, 162], textColor: 255, fontSize: 8 },
    bodyStyles: { fontSize: 9, fontStyle: 'bold', halign: 'center' },
    margin: { left: margin, right: margin },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 20) + 6;

  // Equipment items
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('Equipamentos Identificados', margin, y);

  autoTable(doc, {
    startY: y + 2.5,
    head: [['Fabricante / Modelo', 'Categoria', 'Especificações / Datasheet', 'Valor', 'Status']],
    body: sub.items.length
      ? sub.items.map((it) => [
          it.manufacturer && it.model ? `${it.manufacturer} ${it.model}` : it.brandModel || it.description,
          CATEGORY_LABELS[it.category],
          `${it.datasheetSpecs || it.detectedSpecs || '—'}${it.approvedByCatalog ? ' [Aprovado lista oficial]' : it.datasheetCompliant ? ' [Datasheet conforme]' : ''}`,
          formatBRL(it.totalPrice),
          it.eligible
            ? 'Elegível'
            : it.peripheralPendingDesktop
              ? 'Aguardando Desktop'
              : 'Irregular',
        ])
      : [['—', '—', 'Nenhum item registrado.', '—', '—']],
    theme: 'striped',
    headStyles: { fillColor: [9, 62, 130], textColor: 255, fontSize: 7.5 },
    bodyStyles: { fontSize: 7.2, textColor: [30, 41, 59] },
    columnStyles: { 3: { halign: 'right' } },
    margin: { left: margin, right: margin },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 20) + 6;

  // AI Summary + Manufacturer Supplement + Appeal + Drive path
  const notesRows: Array<[string, string]> = [
    ['Parecer da IA', sub.aiAnalysis?.summary || '—'],
  ];
  if (sub.aiAnalysis?.issues?.length) {
    notesRows.push(['Irregularidades', sub.aiAnalysis.issues.join(' | ')]);
  }
  if (sub.manufacturerInfo) {
    notesRows.push(['Complemento do Fabricante', sub.manufacturerInfo]);
  }
  if (sub.manufacturerDatasheetUrl) {
    notesRows.push(['Link Datasheet (Usuário)', sub.manufacturerDatasheetUrl]);
  }
  if (sub.appealNotes) {
    notesRows.push(['Justificativa / Recurso', sub.appealNotes]);
  }
  if (sub.manualOverride && sub.overrideReason) {
    notesRows.push([`Override Manual (${sub.overrideByEmail})`, sub.overrideReason]);
  }
  notesRows.push([
    'Pasta no Google Drive',
    `prestacao de contas / ${sanitizeCpfForPath(sub.userCpf)}${sub.driveFolderUrl ? `\n${sub.driveFolderUrl}` : ''}`,
  ]);
  notesRows.push([
    'Termo de Adesão (Art. 5º)',
    sub.termAccepted
      ? `Aceito digitalmente em ${formatDateTimeBR(sub.termAcceptedAt)}`
      : 'Pendente',
  ]);

  autoTable(doc, {
    startY: Math.min(y, pageHeight - 40),
    head: [['Campo', 'Detalhamento']],
    body: notesRows,
    theme: 'grid',
    headStyles: { fillColor: [51, 65, 85], textColor: 255, fontSize: 7.5 },
    bodyStyles: { fontSize: 7.3, textColor: [30, 41, 59] },
    columnStyles: { 0: { cellWidth: 46, fontStyle: 'bold' } },
    margin: { left: margin, right: margin },
  });

  // Dedicated Page: Stored Invoice (NF-e)
  doc.addPage();
  doc.setFillColor(11, 78, 162);
  doc.rect(0, 0, pageWidth, 20, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(`NOTA FISCAL ARMAZENADA — ${sub.protocol}`, margin, 9.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(
    `Servidor: ${sub.userName} (${sub.userCpf || 'CPF não informado'})  |  Pasta Drive: prestacao de contas/${sanitizeCpfForPath(sub.userCpf)}`,
    margin,
    15.5
  );

  let invY = 26;
  doc.setTextColor(30, 41, 59);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Arquivo: ${sub.fileName || 'nota-fiscal'}  |  Hash SHA-256: ${(sub.fileHash || '—').slice(0, 48)}`, margin, invY);
  invY += 5;
  if (sub.driveFileUrl) {
    doc.setTextColor(11, 78, 162);
    doc.textWithLink(`Abrir arquivo original no Google Drive: ${sub.driveFileUrl}`, margin, invY, {
      url: sub.driveFileUrl,
    });
    doc.setTextColor(30, 41, 59);
    invY += 6;
  }

  const imageToEmbed = invoiceDataUrl || sub.previewThumbnail || '';
  if (imageToEmbed && imageToEmbed.startsWith('data:image/')) {
    try {
      const format = detectJsPdfImageFormat(imageToEmbed);
      const props = doc.getImageProperties(imageToEmbed);
      const maxW = pageWidth - margin * 2;
      const maxH = pageHeight - invY - margin - 6;
      const ratio = Math.min(maxW / props.width, maxH / props.height);
      const renderW = props.width * ratio;
      const renderH = props.height * ratio;
      const x = margin + (maxW - renderW) / 2;

      doc.setDrawColor(203, 213, 225);
      doc.rect(x - 1, invY - 1, renderW + 2, renderH + 2);
      doc.addImage(imageToEmbed, format, x, invY, renderW, renderH);
    } catch {
      doc.setFontSize(9);
      doc.text(
        'Não foi possível renderizar a prévia da imagem neste PDF. Consulte o arquivo original no link do Google Drive acima.',
        margin,
        invY + 8
      );
    }
  } else {
    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(margin, invY + 4, pageWidth - margin * 2, 40, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('Comprovante armazenado em formato PDF ou sem prévia de imagem local.', margin + 6, invY + 18);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(
      `Consulte o arquivo integral "${sub.fileName || 'nota-fiscal.pdf'}" na pasta Google Drive "prestacao de contas/${sanitizeCpfForPath(sub.userCpf)}".`,
      margin + 6,
      invY + 26
    );
    if (sub.driveFileUrl) {
      doc.setTextColor(11, 78, 162);
      doc.textWithLink(sub.driveFileUrl, margin + 6, invY + 34, { url: sub.driveFileUrl });
      doc.setTextColor(30, 41, 59);
    }
  }

  // List additional files stored in Drive (complementos do fabricante)
  if (sub.driveFiles && sub.driveFiles.length > 0) {
    const extraY = pageHeight - 42;
    if (imageToEmbed && imageToEmbed.startsWith('data:image/')) {
      // Append cleanly on a footer/reference table on a new page if many files
      doc.addPage();
      doc.setFillColor(9, 62, 130);
      doc.rect(0, 0, pageWidth, 16, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.text(`ARQUIVOS ARMAZENADOS NO GOOGLE DRIVE — ${sub.protocol}`, margin, 10.5);

      autoTable(doc, {
        startY: 22,
        head: [['Arquivo', 'Tipo', 'Data de Envio', 'Link Google Drive']],
        body: sub.driveFiles.map((f) => [
          f.name,
          f.kind === 'nota_fiscal' ? 'Nota Fiscal' : 'Complemento Fabricante',
          formatDateTimeBR(f.uploadedAt),
          f.webViewLink,
        ]),
        theme: 'striped',
        headStyles: { fillColor: [11, 78, 162], textColor: 255, fontSize: 8 },
        bodyStyles: { fontSize: 7.2, textColor: [30, 41, 59] },
        margin: { left: margin, right: margin },
      });
    } else {
      autoTable(doc, {
        startY: Math.min(invY + 52, extraY),
        head: [['Arquivo no Google Drive', 'Tipo', 'Data de Envio', 'Link']],
        body: sub.driveFiles.map((f) => [
          f.name,
          f.kind === 'nota_fiscal' ? 'Nota Fiscal' : 'Complemento Fabricante',
          formatDateTimeBR(f.uploadedAt),
          f.webViewLink,
        ]),
        theme: 'striped',
        headStyles: { fillColor: [11, 78, 162], textColor: 255, fontSize: 8 },
        bodyStyles: { fontSize: 7.2, textColor: [30, 41, 59] },
        margin: { left: margin, right: margin },
      });
    }
  }
}

export async function exportMySubmissionPdf(
  submission: Submission,
  invoiceDataUrl?: string
): Promise<void> {
  const logoDataUrl = await loadFaetecLogoDataUrl();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  appendSubmissionDetailAndInvoicePages(doc, submission, invoiceDataUrl, false, logoDataUrl);
  doc.save(`minha-prestacao-${submission.protocol}-${getFileStamp()}.pdf`);
}

