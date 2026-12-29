import { getCachedAccessToken, reauthenticateForGoogleWorkspace } from './firebase';
import type { DriveFileEntry } from '../types';

const DRIVE_ROOT_FOLDER_NAME = 'prestacao de contas';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export interface DriveUploadResult {
  folderId: string;
  folderUrl: string;
  fileEntry: DriveFileEntry;
}

function sanitizeQueryString(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function sanitizeCpfFolderName(cpf: string): string {
  const digits = (cpf || '').replace(/\D/g, '');
  return digits.length >= 11 ? digits.slice(0, 11) : digits || 'sem_cpf';
}

function buildDriveFileName(
  originalName: string,
  kind: 'nota_fiscal' | 'complemento_fabricante',
  protocol?: string
): string {
  const cleanOriginal = originalName
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 80);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const prefix = kind === 'nota_fiscal' ? 'NFE' : 'COMPLEMENTO';
  const prot = protocol ? `${protocol}_` : '';
  return `${prot}${prefix}_${stamp}_${cleanOriginal}`.slice(0, 160);
}

async function ensureToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh) {
    const cached = getCachedAccessToken();
    if (cached) return cached;
  }
  return reauthenticateForGoogleWorkspace();
}

async function findFolder(
  token: string,
  name: string,
  parentId?: string
): Promise<{ id: string; webViewLink: string } | null> {
  const parts = [
    `mimeType = '${FOLDER_MIME}'`,
    `name = '${sanitizeQueryString(name)}'`,
    'trashed = false',
  ];
  if (parentId) {
    parts.push(`'${sanitizeQueryString(parentId)}' in parents`);
  }
  const q = encodeURIComponent(parts.join(' and '));
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,webViewLink)&pageSize=5&spaces=drive`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401 || res.status === 403) {
    throw Object.assign(
      new Error(
        res.status === 403
          ? 'Sem permissão para acessar pastas no Google Drive (403).'
          : 'UNAUTHORIZED'
      ),
      { code: res.status }
    );
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Erro ao consultar pastas no Google Drive (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    files?: Array<{ id?: string; webViewLink?: string }>;
  };
  const hit = data.files?.[0];
  if (!hit?.id) return null;
  return {
    id: hit.id,
    webViewLink: hit.webViewLink || `https://drive.google.com/drive/folders/${hit.id}`,
  };
}

async function createFolder(
  token: string,
  name: string,
  parentId?: string
): Promise<{ id: string; webViewLink: string }> {
  const metadata: Record<string, unknown> = {
    name,
    mimeType: FOLDER_MIME,
  };
  if (parentId) {
    metadata.parents = [parentId];
  }

  const res = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(metadata),
    }
  );

  if (res.status === 401 || res.status === 403) {
    throw Object.assign(
      new Error(
        res.status === 403
          ? 'Sem permissão para criar pastas no Google Drive (403).'
          : 'UNAUTHORIZED'
      ),
      { code: res.status }
    );
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Erro ao criar pasta no Google Drive (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as { id: string; webViewLink?: string };
  return {
    id: data.id,
    webViewLink: data.webViewLink || `https://drive.google.com/drive/folders/${data.id}`,
  };
}

async function ensureFolderWithToken(
  token: string,
  name: string,
  parentId?: string
): Promise<{ id: string; webViewLink: string }> {
  const existing = await findFolder(token, name, parentId);
  if (existing) return existing;
  return createFolder(token, name, parentId);
}

async function multipartUpload(
  token: string,
  file: File,
  driveName: string,
  parentFolderId: string
): Promise<{ id: string; name: string; mimeType: string; webViewLink: string }> {
  const metadata = {
    name: driveName,
    parents: [parentFolderId],
  };

  const formData = new FormData();
  formData.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  formData.append('file', file, driveName);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: formData,
    }
  );

  if (res.status === 401 || res.status === 403) {
    throw Object.assign(
      new Error(
        res.status === 403
          ? 'Sem permissão para enviar arquivos ao Google Drive (403).'
          : 'UNAUTHORIZED'
      ),
      { code: res.status }
    );
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Falha ao enviar arquivo para o Google Drive (${res.status}): ${errText.slice(0, 240)}`);
  }

  const data = (await res.json()) as {
    id: string;
    name?: string;
    mimeType?: string;
    webViewLink?: string;
  };
  return {
    id: data.id,
    name: data.name || driveName,
    mimeType: data.mimeType || file.type || 'application/octet-stream',
    webViewLink: data.webViewLink || `https://drive.google.com/file/d/${data.id}/view`,
  };
}

export async function uploadFileToUserDriveFolder(params: {
  file: File;
  cpf: string;
  kind: 'nota_fiscal' | 'complemento_fabricante';
  protocol?: string;
}): Promise<DriveUploadResult> {
  const cpfFolderName = sanitizeCpfFolderName(params.cpf);
  const driveName = buildDriveFileName(params.file.name, params.kind, params.protocol);

  const runWithToken = async (token: string): Promise<DriveUploadResult> => {
    const root = await ensureFolderWithToken(token, DRIVE_ROOT_FOLDER_NAME);
    const userFolder = await ensureFolderWithToken(token, cpfFolderName, root.id);
    const uploaded = await multipartUpload(token, params.file, driveName, userFolder.id);

    return {
      folderId: userFolder.id,
      folderUrl: userFolder.webViewLink,
      fileEntry: {
        id: uploaded.id,
        name: uploaded.name,
        mimeType: uploaded.mimeType,
        webViewLink: uploaded.webViewLink,
        kind: params.kind,
        uploadedAt: new Date().toISOString(),
        sizeBytes: params.file.size,
      },
    };
  };

  let token = await ensureToken(false);
  try {
    return await runWithToken(token);
  } catch (err) {
    const is401 = err && typeof err === 'object' && 'code' in err && err.code === 401;
    if (!is401) throw err;
    token = await ensureToken(true);
    return runWithToken(token);
  }
}

export async function downloadDriveImageAsDataUrl(
  fileId: string,
  mimeType?: string
): Promise<string | null> {
  if (!fileId) return null;
  if (mimeType && !mimeType.startsWith('image/')) return null;

  const token = getCachedAccessToken();
  if (!token) return null;

  try {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export { DRIVE_ROOT_FOLDER_NAME };
