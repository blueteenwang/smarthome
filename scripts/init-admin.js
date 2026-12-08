const path = require('node:path');
const { Accounts } = require('../lib/accounts');
async function main() {
  const accounts = new Accounts(path.join(process.env.HOMESENSE_DATA_DIR || path.resolve(__dirname, '..'), 'accounts.json'));
  if (accounts.enabled) throw Error('账号系统已初始化');
  await accounts.add({ username: process.env.HOMESENSE_ADMIN_USER, password: process.env.HOMESENSE_ADMIN_PASSWORD, role: 'admin' });
  console.log('管理员初始化完成，请清除初始化密码环境变量并重启服务');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
