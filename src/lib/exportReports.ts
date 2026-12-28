import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ROLE_LABELS,
  STATUS_LABELS,
  formatBRL,
  formatDateBR,
  formatDateTimeBR,
  type AccessLog,
  type AuditLog,
  type Submission,
  type UserProfile,
} from '../types';

export interface ExportBundle {
  users: UserProfile[];
  submissions: Submission[];
  auditLogs: AuditLog[];
  accessLogs: AccessLog[];
  generatedBy: string;
}

function getFileStamp(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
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

export function exportFullReportPdf(bundle: ExportBundle): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Header band
  doc.setFillColor(11, 78, 162);
  doc.rect(0, 0, pageWidth, 24, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('FAETEC · COTA TECNOLÓGICA — RELATÓRIO GERENCIAL', 14, 11);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(
    `Decreto Estadual nº 50.585/2026  |  Gerado em ${formatDateTimeBR(new Date())}  |  Por: ${bundle.generatedBy}`,
    14,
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

  doc.save(`cota-tecnologica-faetec-${getFileStamp()}.pdf`);
}
