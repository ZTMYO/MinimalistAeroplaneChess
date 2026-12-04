const fs = require('fs');
const path = require('path');

const DATA_FILE = path.resolve(__dirname, 'data/log.json');
const MAX_ENTRIES = 500;
const SAVE_DELAY_MS = 5000;

function clientIp(req) {
  const forwarded = req && req.headers ? req.headers['x-forwarded-for'] : null;
  const raw = (typeof forwarded === 'string' && forwarded.split(',')[0].trim())
    || (req && req.headers ? req.headers['cf-connecting-ip'] : null)
    || (req && req.socket ? req.socket.remoteAddress : '')
    || '';
  return String(raw).replace(/^::ffff:/, '');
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
      this.entries = logs.slice(-MAX_ENTRIES);
    } catch (error) {
      if (error.code !== 'ENOENT') console.error('[连接日志] 读取失败:', error.message);
    }
  }

  record(req) {
    const entry = {
      time: new Date().toISOString(),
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
