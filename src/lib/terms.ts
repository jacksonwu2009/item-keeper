/**
 * 使用场景（家庭 / 办公）：决定界面上的叫法（办公点还是地点），以及设备按领用登记还是只记谁在用、保修（家庭）。
 * 两个场景的数据分开记：每个场景一个库（lib/sceneDatabases.ts），切场景就换一套数据，两边的提醒都照常发。
 * 家庭场景的库第一次打开、还是空的时，「默认办公点」改叫「家」（db/settings.ts 的 prepareSceneDatabase）。
 * 鸿蒙版单机模式用同一套叫法；备份里的 scene 字段两边一样（lib/backup.ts）。
 */
import { currentLanguage } from '../i18n/current';
import { textIn } from '../i18n/i18n';

export type Scene = 'home' | 'office';

export const SCENES: readonly Scene[] = ['home', 'office'];

export type Terms = {
  /** 办公点 / 地点：标题、列表行里用（英文是 Offices / Places） */
  place: string;
  /** 句子中间用的写法（英文小写单数 office / place）；中文和 place 一样 */
  placeInline: string;
  newPlacePlaceholder: string;
  /**
   * 这个场景的库里第一个地点的名字（库里建的是「默认办公点」，家庭场景的库第一次打开时改成「家」）。
   * 是存进库里的值，不跟着语言变（显示时按 i18n/builtins 的办法翻，见 docs/i18n.md「存库的内置选项」）
   */
  defaultPlaceName: string;
  /** 人员名单：员工名单 / 家庭成员 */
  roster: string;
  /** 名单页上面那句说明 */
  rosterHint: string;
  /** 名单页加人时姓名、备注框的示例 */
  personNamePlaceholder: string;
  personNotePlaceholder: string;
  /** 设备上记的人：领用记录 / 「谁在用」记录（名单里改名时确认框里的说法） */
  assignmentRecords: string;
};

/**
 * 叫法按当前语言（locales/<语言>/common.json 的 terms）：每次读的时候取，换了语言读到的就是新语言的。
 * 只有 defaultPlaceName 是存库的值，固定写中文
 */
function sceneTerms(scene: 'office' | 'home', defaultPlaceName: string): Terms {
  const text = (key: string) => textIn(currentLanguage(), `common.terms.${scene}.${key}`);
  return {
    get place() {
      return text('place');
    },
    get placeInline() {
      return text('placeInline');
    },
    get newPlacePlaceholder() {
      return text('newPlacePlaceholder');
    },
    defaultPlaceName,
    get roster() {
      return text('roster');
    },
    get rosterHint() {
      return text('rosterHint');
    },
    get personNamePlaceholder() {
      return text('personNamePlaceholder');
    },
    get personNotePlaceholder() {
      return text('personNotePlaceholder');
    },
    get assignmentRecords() {
      return text('assignmentRecords');
    },
  };
}

const OFFICE_TERMS: Terms = sceneTerms('office', '默认办公点'); // i18n-allow: 存库的值（库里建的第一个地点名）

const HOME_TERMS: Terms = sceneTerms('home', '家'); // i18n-allow: 存库的值（家庭场景的库改成的地点名）

export function termsFor(scene: Scene): Terms {
  return scene === 'home' ? HOME_TERMS : OFFICE_TERMS;
}

export function isScene(value: unknown): value is Scene {
  return value === 'home' || value === 'office';
}

/** 两个场景的名字：按当前语言，读的时候取 */
export const SCENE_LABELS: Readonly<Record<Scene, string>> = {
  get home() {
    return textIn(currentLanguage(), 'common.scene.home');
  },
  get office() {
    return textIn(currentLanguage(), 'common.scene.office');
  },
};

/** 两个场景同一时刻都有提醒、合成一条通知时，各自那部分前面加的字（按排通知时的语言） */
export const SCENE_REMINDER_PREFIX: Readonly<Record<Scene, string>> = {
  get home() {
    return textIn(currentLanguage(), 'common.scene.reminderPrefixHome');
  },
  get office() {
    return textIn(currentLanguage(), 'common.scene.reminderPrefixOffice');
  },
};

/** 选场景时（首次打开、设置里）每一项下面的说明 */
export const SCENE_DESCRIPTIONS: Readonly<Record<Scene, string>> = {
  get home() {
    return textIn(currentLanguage(), 'common.scene.homeDescription');
  },
  get office() {
    return textIn(currentLanguage(), 'common.scene.officeDescription');
  },
};

/**
 * 当前场景，给不在组件里的代码用（数据库层抛的错误、导出的 CSV 表头和文件名）：调用时读一次。
 * 组件里用 useTerms()（hooks/useScene），换了场景整个界面按另一个库重新加载。选定场景前按办公。
 */
let activeScene: Scene = 'office';

export function setActiveScene(scene: Scene): void {
  activeScene = scene;
}

export function currentTerms(): Terms {
  return termsFor(activeScene);
}

export function currentScene(): Scene {
  return activeScene;
}

/** 系统起的地点名：库里建的「默认办公点」，家庭场景的库改成的「家」。导入时本机只有一个这样的空地点就直接换成文件里的 */
export const DEFAULT_PLACE_NAMES: readonly string[] = [OFFICE_TERMS.defaultPlaceName, HOME_TERMS.defaultPlaceName];
