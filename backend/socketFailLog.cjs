const fs = require('fs');
const path = require('path');

const DATA_FILE = path.resolve(__dirname, 'data/socketfail_log.json');
const MAX_ENTRIES = 500;
const SAVE_DELAY_MS = 1000;

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatTime(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

class SocketFailLog {
  constructor() {
    this.entries = [];
    this.saveTimer = null;
    this.load();
    this.save();
    const flush = () => this.save();
    process.on('SIGINT', flush);
    process.on('SIGTERM', flush);
    process.on('exit', flush);
  }

  load() {
    try {
      const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      const logs = Array.isArray(data) ? data : (data && Array.isArray(data.logs) ? data.logs : []);
      this.entries = logs.slice(-MAX_ENTRIES);
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('[socket日志] 读取失败:', error.message);
    }
  }

  record(entry = {}) {
    this.entries.push({ time: formatTime(), ...entry });
    if (this.entries.length > MAX_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_ENTRIES);
    }
    this.scheduleSave();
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
      const temp = `${DATA_FILE}.tmp`;
      fs.writeFileSync(temp, JSON.stringify({ logs: this.entries }, null, 2));
      fs.renameSync(temp, DATA_FILE);
    } catch (error) {
      console.error('[socket日志] 写入失败:', error.message);
    }
  }
}

module.exports = { SocketFailLog };
