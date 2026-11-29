/**
 * 所有语言的文案，打包进 App（不联网下载）。每种语言一个目录、每个模块一个 JSON（docs/i18n.md）。
 * 加模块：每种语言的目录里都加同名 JSON，再在这里照样加一行 import、在 MODULES 和下面的表里加上。
 * 这个文件只 import JSON，不碰 React Native，单测、格式化工具都能直接用。
 */
import type { Language } from './languages';

import zhHansCommon from './locales/zh-Hans/common.json';
import zhHansSettings from './locales/zh-Hans/settings.json';
import zhHansCurrency from './locales/zh-Hans/currency.json';
import zhHansFormat from './locales/zh-Hans/format.json';
import zhHansErrors from './locales/zh-Hans/errors.json';
import zhHansHome from './locales/zh-Hans/home.json';
import zhHansStock from './locales/zh-Hans/stock.json';
import zhHansDevices from './locales/zh-Hans/devices.json';
import zhHansOrders from './locales/zh-Hans/orders.json';
import zhHansStocktake from './locales/zh-Hans/stocktake.json';
import zhHansReport from './locales/zh-Hans/report.json';
import zhHansReminders from './locales/zh-Hans/reminders.json';
import zhHansAuth from './locales/zh-Hans/auth.json';
import zhHansSync from './locales/zh-Hans/sync.json';
import zhHansBackup from './locales/zh-Hans/backup.json';
import zhHansOffices from './locales/zh-Hans/offices.json';
import zhHansUpdates from './locales/zh-Hans/updates.json';

import zhHantCommon from './locales/zh-Hant/common.json';
import zhHantSettings from './locales/zh-Hant/settings.json';
import zhHantCurrency from './locales/zh-Hant/currency.json';
import zhHantFormat from './locales/zh-Hant/format.json';
import zhHantErrors from './locales/zh-Hant/errors.json';
import zhHantHome from './locales/zh-Hant/home.json';
import zhHantStock from './locales/zh-Hant/stock.json';
import zhHantDevices from './locales/zh-Hant/devices.json';
import zhHantOrders from './locales/zh-Hant/orders.json';
import zhHantStocktake from './locales/zh-Hant/stocktake.json';
import zhHantReport from './locales/zh-Hant/report.json';
import zhHantReminders from './locales/zh-Hant/reminders.json';
import zhHantAuth from './locales/zh-Hant/auth.json';
import zhHantSync from './locales/zh-Hant/sync.json';
import zhHantBackup from './locales/zh-Hant/backup.json';
import zhHantOffices from './locales/zh-Hant/offices.json';
import zhHantUpdates from './locales/zh-Hant/updates.json';

import enCommon from './locales/en/common.json';
import enSettings from './locales/en/settings.json';
import enCurrency from './locales/en/currency.json';
import enFormat from './locales/en/format.json';
import enErrors from './locales/en/errors.json';
import enHome from './locales/en/home.json';
import enStock from './locales/en/stock.json';
import enDevices from './locales/en/devices.json';
import enOrders from './locales/en/orders.json';
import enStocktake from './locales/en/stocktake.json';
import enReport from './locales/en/report.json';
import enReminders from './locales/en/reminders.json';
import enAuth from './locales/en/auth.json';
import enSync from './locales/en/sync.json';
import enBackup from './locales/en/backup.json';
import enOffices from './locales/en/offices.json';
import enUpdates from './locales/en/updates.json';

import jaCommon from './locales/ja/common.json';
import jaSettings from './locales/ja/settings.json';
import jaCurrency from './locales/ja/currency.json';
import jaFormat from './locales/ja/format.json';
import jaErrors from './locales/ja/errors.json';
import jaHome from './locales/ja/home.json';
import jaStock from './locales/ja/stock.json';
import jaDevices from './locales/ja/devices.json';
import jaOrders from './locales/ja/orders.json';
import jaStocktake from './locales/ja/stocktake.json';
import jaReport from './locales/ja/report.json';
import jaReminders from './locales/ja/reminders.json';
import jaAuth from './locales/ja/auth.json';
import jaSync from './locales/ja/sync.json';
import jaBackup from './locales/ja/backup.json';
import jaOffices from './locales/ja/offices.json';
import jaUpdates from './locales/ja/updates.json';

import koCommon from './locales/ko/common.json';
import koSettings from './locales/ko/settings.json';
import koCurrency from './locales/ko/currency.json';
import koFormat from './locales/ko/format.json';
import koErrors from './locales/ko/errors.json';
import koHome from './locales/ko/home.json';
import koStock from './locales/ko/stock.json';
import koDevices from './locales/ko/devices.json';
import koOrders from './locales/ko/orders.json';
import koStocktake from './locales/ko/stocktake.json';
import koReport from './locales/ko/report.json';
import koReminders from './locales/ko/reminders.json';
import koAuth from './locales/ko/auth.json';
import koSync from './locales/ko/sync.json';
import koBackup from './locales/ko/backup.json';
import koOffices from './locales/ko/offices.json';
import koUpdates from './locales/ko/updates.json';

import viCommon from './locales/vi/common.json';
import viSettings from './locales/vi/settings.json';
import viCurrency from './locales/vi/currency.json';
import viFormat from './locales/vi/format.json';
import viErrors from './locales/vi/errors.json';
import viHome from './locales/vi/home.json';
import viStock from './locales/vi/stock.json';
import viDevices from './locales/vi/devices.json';
import viOrders from './locales/vi/orders.json';
import viStocktake from './locales/vi/stocktake.json';
import viReport from './locales/vi/report.json';
import viReminders from './locales/vi/reminders.json';
import viAuth from './locales/vi/auth.json';
import viSync from './locales/vi/sync.json';
import viBackup from './locales/vi/backup.json';
import viOffices from './locales/vi/offices.json';
import viUpdates from './locales/vi/updates.json';

import thCommon from './locales/th/common.json';
import thSettings from './locales/th/settings.json';
import thCurrency from './locales/th/currency.json';
import thFormat from './locales/th/format.json';
import thErrors from './locales/th/errors.json';
import thHome from './locales/th/home.json';
import thStock from './locales/th/stock.json';
import thDevices from './locales/th/devices.json';
import thOrders from './locales/th/orders.json';
import thStocktake from './locales/th/stocktake.json';
import thReport from './locales/th/report.json';
import thReminders from './locales/th/reminders.json';
import thAuth from './locales/th/auth.json';
import thSync from './locales/th/sync.json';
import thBackup from './locales/th/backup.json';
import thOffices from './locales/th/offices.json';
import thUpdates from './locales/th/updates.json';

import idCommon from './locales/id/common.json';
import idSettings from './locales/id/settings.json';
import idCurrency from './locales/id/currency.json';
import idFormat from './locales/id/format.json';
import idErrors from './locales/id/errors.json';
import idHome from './locales/id/home.json';
import idStock from './locales/id/stock.json';
import idDevices from './locales/id/devices.json';
import idOrders from './locales/id/orders.json';
import idStocktake from './locales/id/stocktake.json';
import idReport from './locales/id/report.json';
import idReminders from './locales/id/reminders.json';
import idAuth from './locales/id/auth.json';
import idSync from './locales/id/sync.json';
import idBackup from './locales/id/backup.json';
import idOffices from './locales/id/offices.json';
import idUpdates from './locales/id/updates.json';

import esCommon from './locales/es/common.json';
import esSettings from './locales/es/settings.json';
import esCurrency from './locales/es/currency.json';
import esFormat from './locales/es/format.json';
import esErrors from './locales/es/errors.json';
import esHome from './locales/es/home.json';
import esStock from './locales/es/stock.json';
import esDevices from './locales/es/devices.json';
import esOrders from './locales/es/orders.json';
import esStocktake from './locales/es/stocktake.json';
import esReport from './locales/es/report.json';
import esReminders from './locales/es/reminders.json';
import esAuth from './locales/es/auth.json';
import esSync from './locales/es/sync.json';
import esBackup from './locales/es/backup.json';
import esOffices from './locales/es/offices.json';
import esUpdates from './locales/es/updates.json';

import ptBRCommon from './locales/pt-BR/common.json';
import ptBRSettings from './locales/pt-BR/settings.json';
import ptBRCurrency from './locales/pt-BR/currency.json';
import ptBRFormat from './locales/pt-BR/format.json';
import ptBRErrors from './locales/pt-BR/errors.json';
import ptBRHome from './locales/pt-BR/home.json';
import ptBRStock from './locales/pt-BR/stock.json';
import ptBRDevices from './locales/pt-BR/devices.json';
import ptBROrders from './locales/pt-BR/orders.json';
import ptBRStocktake from './locales/pt-BR/stocktake.json';
import ptBRReport from './locales/pt-BR/report.json';
import ptBRReminders from './locales/pt-BR/reminders.json';
import ptBRAuth from './locales/pt-BR/auth.json';
import ptBRSync from './locales/pt-BR/sync.json';
import ptBRBackup from './locales/pt-BR/backup.json';
import ptBROffices from './locales/pt-BR/offices.json';
import ptBRUpdates from './locales/pt-BR/updates.json';

/** 模块名：键的第一段（settings.language.title 的 settings），也是 JSON 文件名 */
export const MODULES = ['common', 'settings', 'currency', 'format', 'errors', 'home', 'stock', 'devices', 'orders', 'stocktake', 'report', 'reminders', 'auth', 'sync', 'backup', 'offices', 'updates'] as const;

export type Module = (typeof MODULES)[number];

/** 源语言（简体中文）的文案：键的类型从它来（i18n/i18next.d.ts） */
export const SOURCE_RESOURCES = {
  common: zhHansCommon,
  settings: zhHansSettings,
  currency: zhHansCurrency,
  format: zhHansFormat,
  errors: zhHansErrors,
  home: zhHansHome,
  stock: zhHansStock,
  devices: zhHansDevices,
  orders: zhHansOrders,
  stocktake: zhHansStocktake,
  report: zhHansReport,
  reminders: zhHansReminders,
  auth: zhHansAuth,
  sync: zhHansSync,
  backup: zhHansBackup,
  offices: zhHansOffices,
  updates: zhHansUpdates,
};

export type SourceResources = typeof SOURCE_RESOURCES;

/** 每种语言的文案树：第一层是模块名，下面是那个模块的 JSON */
export const RESOURCES: Record<Language, Record<Module, unknown>> = {
  'zh-Hans': SOURCE_RESOURCES,
  'zh-Hant': {
    common: zhHantCommon,
    settings: zhHantSettings,
    currency: zhHantCurrency,
    format: zhHantFormat,
    errors: zhHantErrors,
    home: zhHantHome,
    stock: zhHantStock,
    devices: zhHantDevices,
    orders: zhHantOrders,
    stocktake: zhHantStocktake,
    report: zhHantReport,
    reminders: zhHantReminders,
    auth: zhHantAuth,
    sync: zhHantSync,
    backup: zhHantBackup,
    offices: zhHantOffices,
    updates: zhHantUpdates,
  },
  en: {
    common: enCommon,
    settings: enSettings,
    currency: enCurrency,
    format: enFormat,
    errors: enErrors,
    home: enHome,
    stock: enStock,
    devices: enDevices,
    orders: enOrders,
    stocktake: enStocktake,
    report: enReport,
    reminders: enReminders,
    auth: enAuth,
    sync: enSync,
    backup: enBackup,
    offices: enOffices,
    updates: enUpdates,
  },
  ja: {
    common: jaCommon,
    settings: jaSettings,
    currency: jaCurrency,
    format: jaFormat,
    errors: jaErrors,
    home: jaHome,
    stock: jaStock,
    devices: jaDevices,
    orders: jaOrders,
    stocktake: jaStocktake,
    report: jaReport,
    reminders: jaReminders,
    auth: jaAuth,
    sync: jaSync,
    backup: jaBackup,
    offices: jaOffices,
    updates: jaUpdates,
  },
  ko: {
    common: koCommon,
    settings: koSettings,
    currency: koCurrency,
    format: koFormat,
    errors: koErrors,
    home: koHome,
    stock: koStock,
    devices: koDevices,
    orders: koOrders,
    stocktake: koStocktake,
    report: koReport,
    reminders: koReminders,
    auth: koAuth,
    sync: koSync,
    backup: koBackup,
    offices: koOffices,
    updates: koUpdates,
  },
  vi: {
    common: viCommon,
    settings: viSettings,
    currency: viCurrency,
    format: viFormat,
    errors: viErrors,
    home: viHome,
    stock: viStock,
    devices: viDevices,
    orders: viOrders,
    stocktake: viStocktake,
    report: viReport,
    reminders: viReminders,
    auth: viAuth,
    sync: viSync,
    backup: viBackup,
    offices: viOffices,
    updates: viUpdates,
  },
  th: {
    common: thCommon,
    settings: thSettings,
    currency: thCurrency,
    format: thFormat,
    errors: thErrors,
    home: thHome,
    stock: thStock,
    devices: thDevices,
    orders: thOrders,
    stocktake: thStocktake,
    report: thReport,
    reminders: thReminders,
    auth: thAuth,
    sync: thSync,
    backup: thBackup,
    offices: thOffices,
    updates: thUpdates,
  },
  id: {
    common: idCommon,
    settings: idSettings,
    currency: idCurrency,
    format: idFormat,
    errors: idErrors,
    home: idHome,
    stock: idStock,
    devices: idDevices,
    orders: idOrders,
    stocktake: idStocktake,
    report: idReport,
    reminders: idReminders,
    auth: idAuth,
    sync: idSync,
    backup: idBackup,
    offices: idOffices,
    updates: idUpdates,
  },
  es: {
    common: esCommon,
    settings: esSettings,
    currency: esCurrency,
    format: esFormat,
    errors: esErrors,
    home: esHome,
    stock: esStock,
    devices: esDevices,
    orders: esOrders,
    stocktake: esStocktake,
    report: esReport,
    reminders: esReminders,
    auth: esAuth,
    sync: esSync,
    backup: esBackup,
    offices: esOffices,
    updates: esUpdates,
  },
  'pt-BR': {
    common: ptBRCommon,
    settings: ptBRSettings,
    currency: ptBRCurrency,
    format: ptBRFormat,
    errors: ptBRErrors,
    home: ptBRHome,
    stock: ptBRStock,
    devices: ptBRDevices,
    orders: ptBROrders,
    stocktake: ptBRStocktake,
    report: ptBRReport,
    reminders: ptBRReminders,
    auth: ptBRAuth,
    sync: ptBRSync,
    backup: ptBRBackup,
    offices: ptBROffices,
    updates: ptBRUpdates,
  },
};
