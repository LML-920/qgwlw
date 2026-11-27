import { EMPLOYEE_STORAGE_KEY, normalizeEmployees } from './personnel.js';

const ENDPOINT = '/.netlify/functions/personnel';
const BINDING_STORAGE_KEY = 'mine-safe-binding-stamp-v1';
const POLL_INTERVAL = 5000;
const ACK_FRESH_MS = 45000;
const ACK_WAIT_MS = 30000;

export default {
  data() {
    return {
      syncError: '', saveStage: '', syncLoading: false, cloudRevision: 0, cloudNextId: 5,
      cloudLoaded: false, cloudUpdatedAt: 0, bindingSince: 0, editorStale: false,
      syncAck: null, syncTimer: null, deleteDraft: null
    };
  },
  computed: {
    syncBusy() { return Boolean(this.saveStage); },
    p4RecentlyConfirmed() {
      return this.clockNow - Date.parse(this.syncAck?.receivedAt) < ACK_FRESH_MS;
    },
    syncProgress() {
      if (this.syncBusy || !this.cloudRevision) return 0;
      return this.syncAck?.status === 'applied' &&
        this.syncAck.revision === this.cloudRevision &&
        this.syncAck.count === this.workers.length ? 2 : 1;
    },
    syncLabel() {
      if (this.saveStage === 'photo') return '正在上传基站头像';
      if (this.saveStage === 'registry') return '正在保存云端档案';
      if (this.syncError) return '档案云端暂不可用';
      if (!this.cloudLoaded) return '正在连接档案云端';
      if (!this.cloudRevision) return '云端尚未建立档案';
      if (this.syncProgress === 2) {
        return `P4 已应用版本 ${this.cloudRevision}${this.p4RecentlyConfirmed ? '' : ' · 回执已过期'}`;
      }
      return `等待 P4 确认版本 ${this.cloudRevision}`;
    },
    syncHint() {
      if (this.syncBusy) return '';
      if (this.syncError) return this.syncError;
      if (this.syncProgress !== 1) return '';
      if (this.cloudUpdatedAt && this.clockNow - this.cloudUpdatedAt >= ACK_WAIT_MS) {
        return '云端已保存。基站联网后会自动上报已应用的版本。';
      }
      return '云端已保存，等待基站上报已应用的版本。';
    }
  },
  onLoad() {
    try { this.bindingSince = Number(uni.getStorageSync(BINDING_STORAGE_KEY)) || 0; } catch {}
    this.loadCloudEmployees();
    this.syncTimer = setInterval(() => this.loadCloudEmployees(), POLL_INTERVAL);
    globalThis.document?.addEventListener('visibilitychange', this.refreshVisiblePersonnel);
  },
  onUnload() {
    clearInterval(this.syncTimer);
    globalThis.document?.removeEventListener('visibilitychange', this.refreshVisiblePersonnel);
  },
  methods: {
    refreshVisiblePersonnel() {
      if (globalThis.document?.visibilityState === 'visible') void this.loadCloudEmployees();
    },
    async personnelRequest(query = '', body = null) {
      try {
        const response = await fetch(ENDPOINT + query, {
          method: body ? 'POST' : 'GET',
          ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { headers: {}, cache: 'no-store' }),
          signal: AbortSignal.timeout(15000)
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result) throw Error(result?.error || '档案服务暂不可用，请稍后重试');
        return result;
      } catch (error) {
        if (error.name === 'TimeoutError' || error.name === 'AbortError') throw Error('档案服务响应超时，请稍后重试');
        if (error instanceof TypeError) throw Error('无法连接档案云端，请检查网络');
        throw error;
      }
    },
    applyPersonnel(employees) {
      const old = this.workers.find(item => item.device)?.id;
      const next = normalizeEmployees(employees);
      let previousStamp;
      try { previousStamp = uni.getStorageSync(BINDING_STORAGE_KEY); } catch {}
      if (old !== next.find(item => item.device)?.id || (Number(previousStamp) || 0) !== this.bindingSince) {
        for (const key of Object.keys(this.historyRecords || {})) this.historyRecords[key] = [];
        this.updateTime = ''; this.sensorTimestamp = 0;
        this.saveHistory?.();
      }
      this.workers = next;
      if (!next.some(item => item.id === this.selectedEmployeeId)) this.selectedEmployeeId = next[0]?.id || '';
      try {
        uni.setStorageSync(EMPLOYEE_STORAGE_KEY, next);
        uni.setStorageSync(BINDING_STORAGE_KEY, this.bindingSince);
      } catch { this.notify('云端已保存，本机缓存空间不足'); }
    },
    applyCloudRevision(doc) {
      this.cloudRevision = doc.revision;
      this.cloudNextId = doc.nextId;
      this.cloudUpdatedAt = Date.parse(doc.updatedAt) || 0;
      this.bindingSince = Date.parse(doc.bindingChangedAt) || 0;
      this.applyPersonnel(doc.employees);
    },
    async loadCloudEmployees() {
      if (this.syncLoading || this.syncBusy) return;
      const revision = this.cloudRevision;
      this.syncLoading = true;
      try {
        const doc = await this.personnelRequest(revision ? `?since=${revision}` : '');
        // An earlier poll must not replace an edit saved while its request was in flight.
        if (this.syncBusy || this.cloudRevision !== revision || doc.revision < revision) return;
        this.syncAck = doc.ack;
        this.syncError = '';
        this.cloudLoaded = true;
        if (doc.revision > revision) {
          this.applyCloudRevision(doc);
          if (this.employeeEditorOpen) {
            this.editorStale = true;
            this.editorError = '云端档案已变化，请关闭并重新编辑，避免覆盖他人修改';
          }
          this.deleteDraft = null;
        }
      } catch (error) {
        if (!this.syncBusy && this.cloudRevision === revision) this.syncError = error.message;
      } finally {
        this.syncLoading = false;
      }
    },
    async publishPersonnel(employees, originalId, newId) {
      if (!this.cloudLoaded) throw Error('档案云端尚未加载完成，请稍后再保存');
      if (this.syncBusy) throw Error('正在保存档案，请稍候');
      const revision = this.cloudRevision;
      this.saveStage = 'registry';
      try {
        const prepared = [];
        for (const item of employees) {
          if (/^\/static\/workers\/worker_[1-4]\.png$/.test(item.avatar)) {
            prepared.push({ ...item, avatarKey: '' });
          } else if (item.avatarKey) {
            prepared.push(item);
          } else {
            this.saveStage = 'photo';
            const { avatar, rgb565 } = await encodePortrait(item.avatar);
            const { key } = await this.personnelRequest('?action=photo', { rgb565 });
            prepared.push({ ...item, avatar, avatarKey: key });
          }
        }
        this.saveStage = 'registry';
        const doc = await this.personnelRequest('', { revision, employees: prepared });
        if (originalId && this.selectedEmployeeId === originalId) this.selectedEmployeeId = newId;
        this.applyCloudRevision(doc);
        this.syncError = '';
        this.notify(`云端已保存，等待 P4 确认版本 ${doc.revision}`);
      } finally {
        this.saveStage = '';
        void this.loadCloudEmployees();
      }
    },
    async initializeCloud() {
      try { await this.publishPersonnel(this.workers); } catch (error) { this.notify(error.message); }
    },
    closeDeleteEmployee() {
      if (!this.syncBusy) this.deleteDraft = null;
    },
    async deleteEmployee() {
      if (!this.deleteDraft || this.syncBusy) return;
      try {
        await this.publishPersonnel(this.workers.filter(item => item.id !== this.deleteDraft.id));
        this.deleteDraft = null;
      } catch (error) { this.notify(error.message); }
    }
  }
};

async function encodePortrait(src) {
  const image = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(Error('照片无法解码'));
    image.src = src;
  });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0, 128, 128);
  const rgba = context.getImageData(0, 0, 128, 128).data;
  const bytes = new Uint8Array(32768);
  for (let i = 0; i < 16384; i++) {
    const pixel = ((rgba[i * 4] >> 3) << 11) | ((rgba[i * 4 + 1] >> 2) << 5) | (rgba[i * 4 + 2] >> 3);
    bytes[i * 2] = pixel & 255;
    bytes[i * 2 + 1] = pixel >> 8;
  }
  return { avatar: canvas.toDataURL('image/jpeg', .8), rgb565: btoa(String.fromCharCode(...bytes)) };
}
