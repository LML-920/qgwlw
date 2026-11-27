export const EMPLOYEE_STORAGE_KEY = 'mine-safe-employees-v1';
export const DEFAULT_AVATARS = [...[1, 2, 3, 4].map(id => `/static/workers/worker_${id}.png`), ...['blue-man','blue-woman','yellow-senior','orange-woman'].map(name => `/static/ai-avatars-v3/${name}.webp`)];
export const DEFAULT_EMPLOYEES = [
  { id: 'EMP-001', name: '张建国', role: '采掘作业员', team: '采掘一班', avatar: DEFAULT_AVATARS[0], device: 'ESP32S3' },
  { id: 'EMP-002', name: '李志强', role: '安全巡检员', team: '安全巡检班', avatar: DEFAULT_AVATARS[1], device: '' },
  { id: 'EMP-003', name: '王海涛', role: '设备维护员', team: '设备保障班', avatar: DEFAULT_AVATARS[2], device: '' },
  { id: 'EMP-004', name: '陈志远', role: '采掘作业员', team: '采掘一班', avatar: DEFAULT_AVATARS[3], device: '' }
];

export function validAvatar(value) {
  return typeof value === 'string' && (DEFAULT_AVATARS.includes(value) || /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value)) && value.length < 500000;
}

export function normalizeEmployees(value) {
  if (!Array.isArray(value) || value.length > 40) return DEFAULT_EMPLOYEES.map(item => ({ ...item }));
  const seen = new Set();
  let bound = false;
  const employees = value.filter(item => item && /^EMP-\d{3,6}$/.test(item.id) && !seen.has(item.id) && seen.add(item.id)).map(item => ({
    id: item.id,
    name: String(item.name || '未命名员工').trim().slice(0, 16),
    role: String(item.role || '作业人员').trim().slice(0, 24),
    team: String(item.team || '未分配班组').trim().slice(0, 24),
    avatar: validAvatar(item.avatar) ? item.avatar : DEFAULT_AVATARS[0],
    avatarKey: /^[a-f0-9]{64}$/.test(item.avatarKey || '') ? item.avatarKey : '',
    device: item.device === 'ESP32S3' && !bound && (bound = true) ? 'ESP32S3' : ''
  }));
  return employees;
}

export function normalizeEmployeeId(value) {
  const digits = /^(?:EMP-)?(\d{1,6})$/i.exec(value.trim())?.[1];
  return digits ? `EMP-${digits.padStart(3, '0')}` : '';
}

export function nextEmployeeId(employees, nextId = 1) {
  const used = new Set(employees.map(item => Number(item.id.slice(4))));
  const next = Math.max(nextId, ...Array.from(used, number => number + 1));
  let candidate = next <= 999999 ? next : 1;
  while (used.has(candidate)) candidate += 1;
  return normalizeEmployeeId(String(candidate));
}
