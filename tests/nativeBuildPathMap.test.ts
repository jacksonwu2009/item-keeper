import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { applyNativeBuildPathMap } = require('../plugins/withNativeBuildPathMap.js') as {
  applyNativeBuildPathMap: (settingsGradle: string) => string;
};

/** expo prebuild 生成的 android/settings.gradle 的样子，只留结构 */
const TEMPLATE = `pluginManagement {
  includeBuild("../node_modules/@react-native/gradle-plugin")
}
plugins { id("com.facebook.react.settings") }

rootProject.name = 'item-keeper'

include ':app'
includeBuild(expoAutolinking.reactNativeGradlePlugin)
`;

describe('安卓原生编译不留本机目录（withNativeBuildPathMap）', () => {
  it('在 settings.gradle 末尾给安卓子工程的 CMake 编译加 -ffile-prefix-map，原有内容不动', () => {
    const patched = applyNativeBuildPathMap(TEMPLATE);
    assert.ok(patched.startsWith(TEMPLATE.trimEnd()), '原有内容原样保留在前面');
    assert.match(patched, /-ffile-prefix-map=/);
    // 在每个子工程配置之前挂上（:app 比根 build.gradle 先配置完，写在根 build.gradle 里 :app 用不上）
    assert.match(patched, /gradle\.beforeProject/);
    assert.match(patched, /plugins\.withId\(pluginId\)/);
    assert.match(patched, /'com\.android\.application', 'com\.android\.library'/);
    assert.match(patched, /cmake\.cFlags\.addAll/);
    assert.match(patched, /cmake\.cppFlags\.addAll/);
    // 工程目录、node_modules 真正所在的目录、Gradle 用户目录都换掉
    assert.match(patched, /new File\(projectRoot, 'node_modules'\)\.canonicalFile\.parentFile/);
    assert.match(patched, /gradle\.gradleUserHomeDir/);
  });

  it('路径在打包时由 Gradle 算，不把本机目录写进仓库', () => {
    const patched = applyNativeBuildPathMap(TEMPLATE);
    assert.doesNotMatch(patched, /\/Users\/|\/home\//);
  });

  it('跑两次只加一次', () => {
    const once = applyNativeBuildPathMap(TEMPLATE);
    assert.equal(applyNativeBuildPathMap(once), once);
  });
});
