import type { Calibration, CalorimeterPatch, ChatMessage, ChatResponse, Dashboard, Live, RunPoint } from './types';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  } catch {
    throw new ApiError(0, 'network', 'Không kết nối được máy chủ.');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = body?.error;
    throw new ApiError(res.status, err?.code ?? 'http_error', err?.message ?? `Lỗi HTTP ${res.status}`);
  }
  return body as T;
}

export function fetchDashboard(minutes: number, signal?: AbortSignal) {
  return request<Dashboard>(`/api/dashboard?minutes=${minutes}`, { signal });
}

export function fetchLive(signal?: AbortSignal) {
  return request<{ live: Live | null }>('/api/live', { signal });
}

export function fetchRunPoint(sec: number | null, signal?: AbortSignal) {
  return request<RunPoint>(sec === null ? '/api/run' : `/api/run?sec=${Math.round(sec)}`, { signal });
}

export type ControlCommand =
  | { cmd: 'on' | 'off' | 'cal_empty' | 'cal_full' | 'wifi_scan' }
  | { cmd: 'set_target'; value: number | null }
  | { cmd: 'cal_volume'; value: number }
  | { cmd: 'wifi_connect'; value: string };

export function sendControl(command: ControlCommand, pin: string | null) {
  return request<{ ok: true; id: string }>('/api/control', {
    method: 'POST',
    body: JSON.stringify(command),
    headers: pin ? { 'X-Control-PIN': pin } : {},
  });
}

// Lượng nước nhập tay (g); null = xoá.
export function setWaterMass(g: number | null, pin: string | null) {
  return request<{ ok: true; water: { manualG: number | null; sensorMl: number | null } }>('/api/water', {
    method: 'POST',
    body: JSON.stringify({ g }),
    headers: pin ? { 'X-Control-PIN': pin } : {},
  });
}

// Bắt đầu lần đo mới (đã thay nước). Tắt rồi bật lại PTC vẫn là cùng một lần đo.
export function startNewRun(pin: string | null) {
  return request<{ ok: true }>('/api/runs/new', {
    method: 'POST',
    headers: pin ? { 'X-Control-PIN': pin } : {},
  });
}

// Nhiệt lượng kế: chế độ, khối lượng bình, nhiệt độ phòng, ngưỡng cân bằng nhiệt.
export function setCalorimeter(patch: CalorimeterPatch, pin: string | null) {
  return request<{ ok: true }>('/api/calorimeter', {
    method: 'POST',
    body: JSON.stringify(patch),
    headers: pin ? { 'X-Control-PIN': pin } : {},
  });
}

// Gửi lại kết quả hiệu chuẩn trình duyệt còn giữ khi máy chủ đã mất.
export function restoreCalibration(saved: Calibration, pin: string | null) {
  return request<{ ok: true }>('/api/calorimeter/restore', {
    method: 'POST',
    body: JSON.stringify(saved),
    headers: pin ? { 'X-Control-PIN': pin } : {},
  });
}

export function setEndMass(g: number | null, pin: string | null) {
  return request<{ ok: true; water: { manualG: number | null; endG: number | null } }>('/api/water/end', {
    method: 'POST',
    body: JSON.stringify({ g }),
    headers: pin ? { 'X-Control-PIN': pin } : {},
  });
}

export type ExperimentCommand =
  | { action: 'start'; type: 'mix'; m1: number; m2: number; t2: number; c2: number }
  | { action: 'start'; type: 'ice'; m1: number; m2: number; t2: number }
  | { action: 'finish' | 'clear' };

export function sendExperiment(command: ExperimentCommand, pin: string | null) {
  return request<{ ok: true }>('/api/experiment', {
    method: 'POST',
    body: JSON.stringify(command),
    headers: pin ? { 'X-Control-PIN': pin } : {},
  });
}

export function sendChat(messages: ChatMessage[]) {
  return request<ChatResponse>('/api/chat', {
    method: 'POST',
    body: JSON.stringify({ messages: messages.map(({ role, content }) => ({ role, content })) }),
  });
}
