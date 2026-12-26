import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.resolve(ROOT, '../../杂项/Public');
const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';
const BAT = IS_WIN ? '.bat' : '';

const JAVA_HOME = process.env.JAVA_HOME && existsSync(path.join(process.env.JAVA_HOME, 'bin', `javac${EXE}`))
  ? process.env.JAVA_HOME
  : (existsSync('D:\\MC\\java\\jdk21\\bin\\javac.exe') ? 'D:\\MC\\java\\jdk21' : '');

const ANDROID_SDK = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
  || (existsSync('D:\\MC\\Android\\sdk') ? 'D:\\MC\\Android\\sdk' : '');

if (!JAVA_HOME) throw new Error('未找到可用的 JDK（需要 javac），请设置 JAVA_HOME');
if (!ANDROID_SDK || !existsSync(ANDROID_SDK)) throw new Error(`未找到 Android SDK 目录：${ANDROID_SDK || '(未设置)'}`);

function pickLatestSubdir(parentDir, prefix = '') {
  if (!existsSync(parentDir)) return '';
  const dirs = readdirSync(parentDir)
    .filter(name => name.startsWith(prefix) && statSync(path.join(parentDir, name)).isDirectory())
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return dirs.length ? path.join(parentDir, dirs[dirs.length - 1]) : '';
}

const platformDir = existsSync(path.join(ANDROID_SDK, 'platforms', 'android-34'))
  ? path.join(ANDROID_SDK, 'platforms', 'android-34')
  : pickLatestSubdir(path.join(ANDROID_SDK, 'platforms'), 'android-');
const buildToolsDir = existsSync(path.join(ANDROID_SDK, 'build-tools', '34.0.0'))
  ? path.join(ANDROID_SDK, 'build-tools', '34.0.0')
  : pickLatestSubdir(path.join(ANDROID_SDK, 'build-tools'));

const androidJar = path.join(platformDir, 'android.jar');
if (!existsSync(androidJar)) throw new Error(`未找到 android.jar（已检查 ${platformDir || ANDROID_SDK}）`);
if (!existsSync(path.join(buildToolsDir, `aapt2${EXE}`))) throw new Error(`未找到 build-tools/aapt2（已检查 ${buildToolsDir}）`);

const javac = path.join(JAVA_HOME, 'bin', `javac${EXE}`);
const jarBin = path.join(JAVA_HOME, 'bin', `jar${EXE}`);
const keytool = path.join(JAVA_HOME, 'bin', `keytool${EXE}`);
const javaBin = path.join(JAVA_HOME, 'bin', `java${EXE}`);
const aapt2 = path.join(buildToolsDir, `aapt2${EXE}`);
const zipalign = path.join(buildToolsDir, `zipalign${EXE}`);
const d8Jar = path.join(buildToolsDir, 'lib', 'd8.jar');
const d8Bat = path.join(buildToolsDir, `d8${BAT}`);
const apksignerJar = path.join(buildToolsDir, 'lib', 'apksigner.jar');
const apksignerBat = path.join(buildToolsDir, `apksigner${BAT}`);

const env = {
  ...process.env,
  JAVA_HOME,
  ANDROID_HOME: ANDROID_SDK,
  ANDROID_SDK_ROOT: ANDROID_SDK,
  PATH: `${path.join(JAVA_HOME, 'bin')}${path.delimiter}${process.env.PATH || ''}`
};

function run(bin, args, label) {
  console.log(`[build:apk] ${label}`);
  const argv = args.map(arg => arg.startsWith(ROOT + path.sep) ? path.relative(ROOT, arg) : arg);
  execFileSync(bin, argv, { cwd: ROOT, env, stdio: 'inherit', shell: IS_WIN && bin.endsWith('.bat') });
}

async function copyDir(src, dest) {
  await fs.mkdir(dest, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyDir(s, d);
    else if (entry.isFile()) await fs.copyFile(s, d);
  }
}

function collectFiles(dir, ext, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, ext, out);
    else if (entry.isFile() && full.endsWith(ext)) out.push(full);
  }
  return out;
}

const buildDir = path.join(ROOT, '.apk-build');
const webAssetsDir = path.join(buildDir, 'assets', 'web');
const genDir = path.join(buildDir, 'gen');
const classesDir = path.join(buildDir, 'classes');
const dexDir = path.join(buildDir, 'dex');
const verifyOnly = process.argv.includes('--verify');
const distDir = verifyOnly ? buildDir : path.resolve(ROOT, '../dist');
const {version} = JSON.parse(await fs.readFile(path.resolve(ROOT, '../../package.json'), 'utf8'));
const manifest = await fs.readFile(path.join(ROOT, 'android', 'AndroidManifest.xml'), 'utf8');
if (!manifest.includes(`android:versionName="${version}"`)) throw Error('APK 与项目版本不一致');
const customStore = process.env.GALGAME_SIGN_STORE;
const keystore = customStore ? path.resolve(customStore) : path.join(ROOT, 'android', 'debug.keystore');
if (customStore && (!existsSync(keystore) || !process.env.GALGAME_SIGN_ALIAS ||
    !process.env.GALGAME_STORE_PASS || !process.env.GALGAME_KEY_PASS)) throw Error('请检查发布签名文件与环境变量');
const outApk = path.join(distDir, process.argv.includes('--versioned') || customStore
  ? `gAlgame-${version}${customStore ? '-release' : ''}.apk` : 'gAlgame.apk');

await fs.rm(buildDir, { recursive: true, force: true });
await fs.mkdir(webAssetsDir, { recursive: true });
await fs.mkdir(genDir, { recursive: true });
await fs.mkdir(classesDir, { recursive: true });
await fs.mkdir(dexDir, { recursive: true });
await fs.mkdir(distDir, { recursive: true });

// 1. Stage WebUI bundle into APK assets/web/
console.log('[build:apk] 拷贝 WebUI 静态资源到 assets/web/');
await fs.copyFile(path.join(PUBLIC, 'index.html'), path.join(webAssetsDir, 'index.html'));
await copyDir(path.join(PUBLIC, 'src'), path.join(webAssetsDir, 'src'));
if (existsSync(path.join(PUBLIC, 'assets'))) {
  await copyDir(path.join(PUBLIC, 'assets'), path.join(webAssetsDir, 'assets'));
}
const browserPluginEntries = Object.entries({
  'galgame-unpacker': ['manifest.json', 'client.js', 'unpacker.js', 'noa.js', 'game-scripts.js', 'game-archives.js', 'ons-archives.js', 'escude-archives.js'],
  'mcp-manager': ['manifest.json', 'client.js'],
  'memory-services': ['manifest.json', 'client.js', 'workflow.js', 'studio.js']
}).flatMap(([plugin, files]) => files.map(file => `plugins/${plugin}/${file}`));
for (const entry of browserPluginEntries) {
  const destination = path.join(webAssetsDir, entry);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.copyFile(path.join(PUBLIC, entry), destination);
}

// 2. Compile Android resources with aapt2
const resZip = path.join(buildDir, 'res.zip');
run(aapt2, ['compile', '--dir', path.join(ROOT, 'android', 'res'), '-o', resZip], 'aapt2 compile 资源');

// 3. Link resources and manifest (Note: Windows aapt2 -A writes backslashes in asset paths,
// so we inject assets/ via JDK jar below which guarantees POSIX forward slashes for Android AssetManager)
const unalignedApk = path.join(buildDir, 'unsigned-unaligned.apk');
run(aapt2, [
  'link',
  '-I', androidJar,
  '--manifest', path.join(ROOT, 'android', 'AndroidManifest.xml'),
  '--java', genDir,
  '--auto-add-overlay',
  '-o', unalignedApk,
  resZip
], 'aapt2 link 打包资源与清单');

// 4. Compile Java sources with javac
const javaSources = [
  ...collectFiles(path.join(ROOT, 'android', 'src'), '.java'),
  ...collectFiles(genDir, '.java')
];
run(javac, [
  '-encoding', 'UTF-8',
  '-source', '8',
  '-target', '8',
  '-Xlint:-options',
  '-classpath', androidJar,
  '-d', classesDir,
  ...javaSources
], `javac 编译 ${javaSources.length} 个 Java 源文件`);

// 5. Convert bytecode to Dalvik DEX via d8
const classFiles = collectFiles(classesDir, '.class');
if (existsSync(d8Jar)) {
  run(javaBin, [
    '-Xmx1024m',
    '-cp', d8Jar,
    'com.android.tools.r8.D8',
    '--release',
    '--min-api', '24',
    '--lib', androidJar,
    '--output', dexDir,
    ...classFiles
  ], 'd8 生成 classes.dex');
} else {
  run(d8Bat, ['--release', '--min-api', '24', '--lib', androidJar, '--output', dexDir, ...classFiles], 'd8 生成 classes.dex');
}

// 6. Add classes.dex and POSIX-path assets/web/* into APK archive
run(jarBin, ['uf', unalignedApk, '-C', dexDir, 'classes.dex'], '写入 classes.dex 到 APK');
run(jarBin, ['uf', unalignedApk, '-C', buildDir, 'assets'], '写入 assets/web/*（POSIX 路径）到 APK');

// Verify all APK entries use forward slashes and contain web/index.html, new unpack modules, and third-party notices
const apkEntries = execFileSync(jarBin, ['tf', unalignedApk], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
if (apkEntries.some(e => e.includes('\\'))) {
  throw new Error('APK 内检测到 Windows 反斜杠路径，将导致安卓 AssetManager 无法读取资源');
}
const requiredApkEntries = [
  'assets/web/index.html',
  'assets/web/src/app.js',
  'assets/web/plugins/galgame-unpacker/noa.js',
  'assets/web/src/psb-import.js',
  'assets/web/src/live-card.js',
  'assets/web/src/live-parameters.js',
  'assets/web/src/live-bindings.js',
  'assets/web/src/live-stage.js',
  'assets/web/src/live-portrait.js',
  'assets/web/src/mochi2d-runtime.js',
  'assets/web/src/select-menu.js',
  'assets/web/src/icons.js',
  'assets/web/src/story-memory.js',
  'assets/web/src/story-timeline-runtime.js',
  'assets/web/src/story-save.js',
  'assets/web/src/playback-log.js',
  'assets/web/src/stage-history.js',
  'assets/web/src/history-view.js',
  'assets/web/src/replay-history.js',
  'assets/web/src/game-media.js',
  'assets/web/src/tts-workflow.js',
  'assets/web/src/tts-workflow-canvas.js',
  'assets/web/src/archive-worker.js',
  'assets/web/src/card-identity.js',
  'assets/web/src/game-install.js',
  'assets/web/src/local-config.js',
  'assets/web/src/model-picker.js',
  'assets/web/src/motion.js',
  'assets/web/src/package-workflows.js',
  'assets/web/src/stream-events.js',
  ...Array.from((await fs.readFile(path.join(webAssetsDir,'index.html'),'utf8')).matchAll(/href="\/(src\/[^"]+\.css)"/g), match => 'assets/web/' + match[1]),
  'assets/web/src/stage-media.js',
  'assets/web/src/live-dialogue.js',
  'assets/web/src/workflow-presets.js',
  'assets/web/src/platform.js',
  'assets/web/src/credential-store.js',
  'assets/web/src/workspace-graphs.js',
  'assets/web/src/workflow-graph.js',
  'assets/web/src/workflow-canvas.js',
  'assets/web/src/media-workflow-canvas.js',
  'assets/web/src/workflow-layout.js',
  'assets/web/src/workflow-touch.js',
  'assets/web/src/voice-rules.js',
  'assets/web/assets/third-party-notices.txt',
  'assets/web/assets/bundled-fonts/google-sans-flex.woff2',
  'assets/web/assets/bundled-fonts/noto-serif-sc.woff2',
  ...(existsSync(path.join(PUBLIC, 'assets', 'fonts', 'loli.ttf')) ? ['assets/web/assets/fonts/loli.ttf'] : []),
  ...browserPluginEntries.map(entry => `assets/web/${entry}`)
];
if (!apkEntries.includes('assets/web/assets/fonts/loli.ttf')) {
  console.warn('[build:apk] 本地未提供 assets/fonts/loli.ttf，萝莉体需由用户自行导入');
}
for (const reqEntry of requiredApkEntries) {
  if (!apkEntries.includes(reqEntry)) {
    throw new Error(`APK 缺少必需条目：${reqEntry}`);
  }
}

// 7. Page-align APK with zipalign
const alignedApk = path.join(buildDir, 'unsigned-aligned.apk');
run(zipalign, ['-f', '-p', '4', unalignedApk, alignedApk], 'zipalign 4字节对齐');

// 8. Ensure debug signing keystore exists
if (!existsSync(keystore)) {
  run(keytool, [
    '-genkeypair',
    '-keystore', keystore,
    '-storepass', 'galgame123',
    '-keypass', 'galgame123',
    '-alias', 'galgame',
    '-keyalg', 'RSA',
    '-keysize', '2048',
    '-validity', '10000',
    '-dname', 'CN=gAlgame, OU=Studio, O=gAlgame, L=Local, S=Local, C=CN'
  ], '生成本地签名证书 android/debug.keystore');
}

// 9. Keep signing credentials out of command-line arguments for release builds.
const signing = ['sign', '--ks', keystore, '--ks-key-alias', customStore ? process.env.GALGAME_SIGN_ALIAS : 'galgame',
  '--ks-pass', customStore ? 'env:GALGAME_STORE_PASS' : 'pass:galgame123',
  '--key-pass', customStore ? 'env:GALGAME_KEY_PASS' : 'pass:galgame123',
  '--out', outApk, alignedApk];
const signTool = (args, name) => existsSync(apksignerJar)
  ? run(javaBin, ['-jar', apksignerJar, ...args], name)
  : run(apksignerBat, args, name);
signTool(signing, 'apksigner 签名生成 APK');
signTool(['verify', '--print-certs', outApk], 'apksigner 校验 APK 签名');

// Clean up temporary build folder & signature ids file if generated
await fs.rm(buildDir, { recursive: true, force: true });
await fs.rm(`${outApk}.idsig`, { force: true }).catch(() => {});

if (verifyOnly) {
  console.log('[build:apk] 构建及签名验证通过，已保留原安装包');
  process.exit(0);
}
const stat = await fs.stat(outApk);
console.log(`\n[build:apk] 构建成功：${outApk} (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
