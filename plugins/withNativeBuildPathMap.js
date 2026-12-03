// 安卓原生代码（C/C++）编译时，把打包机器上的目录换成相对写法：
// React Native 和各原生模块的 C++ 代码里有 __FILE__（断言、日志），编译器会把源文件的绝对路径原样写进 .so，
// 安装包里就留下了打包机器的工程目录名、用户目录（比如 /Users/<用户名>/code/<工程目录>/node_modules/...）。
// 这里给每个安卓子工程的 CMake 编译加 -ffile-prefix-map：工程目录（node_modules 是软链时也算它真正所在的目录）
// 换成 ./，Gradle 用户目录换成 GRADLE_USER_HOME/。在哪个目录、哪台机器上打包，包里都一样。
// 路径在打包时由 Gradle 算，不写死在仓库里。
//
// 写在 settings.gradle 的 gradle.beforeProject 里，不写在根 build.gradle 的 subprojects 里：
// React Native 的根工程插件让 :app 在根 build.gradle 跑完之前就配置完了，那时再加的参数 :app 用不上，
// 而 libappmodules.so 和各模块的 react_codegen_*.so 正是 :app 编的。beforeProject 在每个子工程配置之前就挂上，和配置顺序无关。
const { withSettingsGradle } = require('@expo/config-plugins');

const MARKER = 'itemKeeperNativePathMapFlags';

const SETTINGS_GRADLE_BLOCK = `
// 原生代码编译时把本机目录换成相对写法，安装包里不留打包机器的目录（plugins/withNativeBuildPathMap.js）
def ${MARKER} = { ->
    def projectRoot = settings.rootDir.parentFile
    def replacements = [:]
    [projectRoot, projectRoot.canonicalFile, new File(projectRoot, 'node_modules').canonicalFile.parentFile].each { directory ->
        replacements[directory.absolutePath + File.separator] = './'
    }
    [gradle.gradleUserHomeDir, gradle.gradleUserHomeDir.canonicalFile].each { directory ->
        replacements[directory.absolutePath + File.separator] = 'GRADLE_USER_HOME/'
    }
    // 带空格的路径放进编译参数会被拆开，跳过；短的在前、长的在后，前缀互相包含时更具体的那条生效
    replacements.findAll { prefix, replacement -> !(prefix =~ /\\s/) }
        .sort { left, right -> left.key.length() <=> right.key.length() }
        .collect { prefix, replacement -> "-ffile-prefix-map=" + prefix + "=" + replacement }
}()
gradle.beforeProject { subproject ->
    ['com.android.application', 'com.android.library'].each { pluginId ->
        subproject.plugins.withId(pluginId) {
            subproject.android.defaultConfig.externalNativeBuild.cmake.cFlags.addAll(${MARKER})
            subproject.android.defaultConfig.externalNativeBuild.cmake.cppFlags.addAll(${MARKER})
        }
    }
}
`;

/** 在 settings.gradle 末尾加上这一段；已经加过就不再加 */
function applyNativeBuildPathMap(settingsGradle) {
  if (settingsGradle.includes(MARKER)) return settingsGradle;
  return `${settingsGradle.replace(/\s*$/, '\n')}${SETTINGS_GRADLE_BLOCK}`;
}

module.exports = function withNativeBuildPathMap(config) {
  return withSettingsGradle(config, (gradleConfig) => {
    if (gradleConfig.modResults.language !== 'groovy') {
      throw new Error('withNativeBuildPathMap：只支持 groovy 写的 settings.gradle');
    }
    gradleConfig.modResults.contents = applyNativeBuildPathMap(gradleConfig.modResults.contents);
    return gradleConfig;
  });
};

module.exports.applyNativeBuildPathMap = applyNativeBuildPathMap;
