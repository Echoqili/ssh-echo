#!/usr/bin/env node
/**
 * 下载并配置 Windows 版 Oracle Instant Client
 * 用于本地开发和测试 oracle crate
 */
import https from 'https';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const INSTALL_DIR = path.join(PROJECT_ROOT, 'oracle-client');

const BASIC_URL = 'https://download.oracle.com/otn_software/nt/instantclient/2113000/instantclient-basic-windows.x64-21.13.0.0.0dbru.zip';
const SDK_URL = 'https://download.oracle.com/otn_software/nt/instantclient/2113000/instantclient-sdk-windows.x64-21.13.0.0.0dbru.zip';

const BASIC_ZIP = path.join(INSTALL_DIR, 'instantclient-basic.zip');
const SDK_ZIP = path.join(INSTALL_DIR, 'instantclient-sdk.zip');

async function download(url, dest) {
  return new Promise((resolve, reject) => {
    if (fs.existsSync(dest)) {
      console.log(`  已存在: ${path.basename(dest)}`);
      resolve();
      return;
    }
    console.log(`  下载: ${path.basename(dest)}`);
    const file = fs.createWriteStream(dest);
    https.get(url, (response) => {
      if (response.statusCode === 302 || response.statusCode === 301) {
        // 重定向
        download(response.headers.location, dest).then(resolve).catch(reject);
        return;
      }
      if (response.statusCode !== 200) {
        reject(new Error(`HTTP ${response.statusCode}`));
        return;
      }
      const total = parseInt(response.headers['content-length'] || '0', 10);
      let downloaded = 0;
      let lastPct = -1;
      
      response.on('data', (chunk) => {
        downloaded += chunk.length;
        if (total > 0) {
          const pct = Math.floor(downloaded / total * 100);
          if (pct !== lastPct && pct % 10 === 0) {
            process.stdout.write(`  ${pct}%`);
            lastPct = pct;
          }
        }
      });
      response.pipe(file);
      file.on('finish', () => {
        file.close();
        console.log(`\n  完成: ${path.basename(dest)}`);
        resolve();
      });
    }).on('error', (err) => {
      fs.unlink(dest, () => {});
      reject(err);
    });
  });
}

async function main() {
  console.log('Oracle Instant Client for Windows 安装');
  console.log('安装目录:', INSTALL_DIR);
  console.log('');

  if (!fs.existsSync(INSTALL_DIR)) {
    fs.mkdirSync(INSTALL_DIR, { recursive: true });
  }

  // 检查是否已解压
  const instantClientDir = path.join(INSTALL_DIR, 'instantclient_21_13');
  if (fs.existsSync(instantClientDir)) {
    console.log('✓ Oracle Instant Client 已安装');
    console.log(`  路径: ${instantClientDir}`);
  } else {
    console.log('[1] 下载 Basic 包...');
    await download(BASIC_URL, BASIC_ZIP);

    console.log('[2] 下载 SDK 包...');
    await download(SDK_URL, SDK_ZIP);

    console.log('[3] 解压...');
    // 使用 PowerShell 解压
    try {
      execSync(`powershell -Command "Expand-Archive -Path '${BASIC_ZIP}' -DestinationPath '${INSTALL_DIR}' -Force"`, { stdio: 'inherit' });
      execSync(`powershell -Command "Expand-Archive -Path '${SDK_ZIP}' -DestinationPath '${INSTALL_DIR}' -Force"`, { stdio: 'inherit' });
      console.log('  解压完成');
    } catch (e) {
      console.error('解压失败:', e.message);
      process.exit(1);
    }
  }

  // 验证
  console.log('');
  console.log('[4] 验证安装');
  const dllPath = path.join(instantClientDir, 'oci.dll');
  if (fs.existsSync(dllPath)) {
    console.log('✓ oci.dll 存在');
  } else {
    console.log('✗ oci.dll 未找到');
  }

  const sdkInclude = path.join(instantClientDir, 'sdk', 'include');
  if (fs.existsSync(sdkInclude)) {
    console.log('✓ SDK include 目录存在');
  } else {
    console.log('✗ SDK include 目录未找到');
  }

  console.log('');
  console.log('=== 配置说明 ===');
  console.log('设置以下环境变量以使 oracle crate 能找到客户端库：');
  console.log(`  set PATH=${instantClientDir};%PATH%`);
  console.log(`  set ORACLE_HOME=${instantClientDir}`);
  console.log(`  set LIB=${instantClientDir}\\sdk\\lib\\msvc;%LIB%`);
  console.log('');
  console.log('或者在运行 cargo 前设置：');
  console.log(`  $env:PATH = "${instantClientDir};$env:PATH"`);
  console.log(`  $env:ORACLE_HOME = "${instantClientDir}"`);
}

main().catch(err => {
  console.error('安装失败:', err);
  process.exit(1);
});
