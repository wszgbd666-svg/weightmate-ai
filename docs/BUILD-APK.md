# 打包 Android APK

## 两种方式

### 方式一：EAS 云构建（推荐，最省事）

```bash
cd apps/mobile
npx eas-cli build -p android --profile preview
```

前提：EAS 免费额度（每月 10 次）未用完。额度查询：

```bash
npx eas-cli build:list --platform android --limit 8
```

额度用完会提示 `This account has used its Android builds from the Free plan this month`，
次月 1 日重置。付费 $19/月 可解除限制。

### 方式二：本地 Gradle 构建

需要：JDK 17、Android SDK（platform-34 及以上）、Gradle 依赖可正常下载。

```bash
cd apps/mobile
npx expo prebuild --platform android --clean
cd android
./gradlew assembleRelease
```

产物：`apps/mobile/android/app/build/outputs/apk/release/app-release.apk`

签名：`android/app/build.gradle` 中 release 复用 `debug.keystore`，可直接安装
（与 EAS 签名不同，安装前需卸载旧版）。

## 已知坑（本仓库专用）

### 1. monorepo 下 Metro 找不到入口

**现象**

```
Error: Unable to resolve module ./index.js from <repo-root>.
```

**原因**

`expo export:embed` 需要一个位置参数指定项目目录，缺省时用进程 cwd
（本仓库中为仓库根），而 `expo-router` 安装在根 `node_modules`，
按 `apps/mobile` 的层级解析才正确。

**手动绕过（已验证可用）**

```bash
cd apps/mobile
npx expo export:embed \
  --platform android --dev false \
  --bundle-output android/app/src/main/assets/index.android.bundle \
  --assets-dest android/app/src/main/res
```

bundle 生成成功（1281 modules）。之后 Gradle 端如何消费这个预生成的 bundle，
在本仓库的 RN Gradle Plugin 版本上没有对应属性（`bundleInRelease` 不存在），
`-x createBundleReleaseJsAndAssets` 又会破坏 `mapReleaseSourceSetPaths` 的依赖链，
所以本地构建仍可能失败。

**因此：本机优先用 EAS 云构建。**

### 2. Gradle 依赖下载慢 / 卡住

配置 `~/.gradle/init.gradle` 指向阿里云镜像：

```groovy
def mirrors = [
    'https://maven.aliyun.com/repository/google',
    'https://maven.aliyun.com/repository/public',
    'https://maven.aliyun.com/repository/gradle-plugin',
]
settingsEvaluated { settings ->
    settings.pluginManagement.repositories { mirrors.each { u -> maven { url u } } }
}
allprojects {
    buildscript.repositories { mirrors.each { u -> maven { url u } } }
    repositories { mirrors.each { u -> maven { url u } } }
}
```

### 3. Gradle 发行版下载失败

wrapper 需要 `gradle-8.10.2-all.zip`。失败时从镜像下：

```bash
cd ~/.gradle/wrapper/dists/gradle-8.10.2-all/<hash>/
curl -o gradle-8.10.2-all.zip \
  https://mirrors.cloud.tencent.com/gradle/gradle-8.10.2-all.zip
```

## 版本号

改 `apps/mobile/app.json`：

```json
"version": "1.1.0",
"android": { "versionCode": 11 }
```

EAS 构建时 `versionCode` 由远程管理，本地构建读 app.json。
