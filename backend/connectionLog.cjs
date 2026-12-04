const fs = require('fs');
const path = require('path');

const DATA_FILE = path.resolve(__dirname, 'data/log.json');
const MAX_ENTRIES = 500;
const SAVE_DELAY_MS = 5000;

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatTime(value) {
  if (value === undefined || value === null || value === '') return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function firstHeader(value) {
  if (Array.isArray(value)) return value[0] || '';
  return typeof value === 'string' ? value.split(',')[0].trim() : '';
}

function cleanIp(value) {
  let ip = firstHeader(value);
  if (!ip || ip.toLowerCase() === 'unknown') return '';
  ip = ip.replace(/^for=/i, '').replace(/^"|"$/g, '').trim();
  if (ip.startsWith('[')) {
    const end = ip.indexOf(']');
    if (end > 0) ip = ip.slice(1, end);
  }
  ip = ip.replace(/^::ffff:/i, '');
  if (ip === '::1') return '127.0.0.1';
  return ip;
}

function clientIp(req) {
  const headers = req && req.headers ? req.headers : {};
  const forwarded = typeof headers.forwarded === 'string'
    ? headers.forwarded.split(',')[0]
    : '';
  const candidates = [
    headers['cf-connecting-ip'],
    headers['true-client-ip'],
    headers['x-real-ip'],
    headers['x-forwarded-for'],
    forwarded,
    req && req.socket ? req.socket.remoteAddress : ''
  ];
  for (const candidate of candidates) {
    const ip = cleanIp(candidate);
    if (ip) return ip;
  }
  return '未知';
}

class ConnectionLog {
  constructor() {
    this.entries = [];
    this.saveTimer = null;
    this.load();
    const flush = () => this.save();
    process.on('SIGINT', flush);
    process.on('SIGTERM', flush);
    process.on('exit', flush);
  }

  load() {
    try {
      const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      const logs = Array.isArray(data) ? data : (data && Array.isArray(data.logs) ? data.logs : []);
      this.entries = logs.slice(-MAX_ENTRIES).map((entry) => ({
        ...entry,
        time: formatTime(entry && entry.time),
        ip: cleanIp(entry && entry.ip) || (entry && entry.ip) || ''
      }));
      this.save();
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('[连接日志] 读取失败:', error.message);
    }
  }

  record(req) {
    const entry = {
      time: formatTime(new Date()),
      ip: clientIp(req),
      playerId: null
    };
    this.entries.push(entry);
    if (this.entries.length > MAX_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_ENTRIES);
    }
    this.scheduleSave();
    return entry;
  }

  scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, SAVE_DELAY_MS);
    if (this.saveTimer.unref) this.saveTimer.unref();
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
      const payload = JSON.stringify({ logs: this.entries }, null, 2);
      const temp = `${DATA_FILE}.tmp`;
      fs.writeFileSync(temp, payload);
      fs.renameSync(temp, DATA_FILE);
    } catch (error) {
      console.error('[连接日志] 写入失败:', error.message);
    }
  }
}

module.exports = { ConnectionLog };
