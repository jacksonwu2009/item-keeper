import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { i18n } from '../i18n/i18n';
import { safeFileName } from './csv';

/** 把 CSV 文本存成文件，用系统分享发出去（存到「文件」、发微信、发邮件……）。 */
export async function shareCsv(fileName: string, csvText: string, dialogTitle = i18n.t('common.export.shareTitle')): Promise<void> {
  const name = safeFileName(fileName.replace(/\.csv$/i, '')) || 'export';
  const file = new File(Paths.cache, `${name}.csv`);
  file.create({ overwrite: true });
  await file.write(csvText);
  if (!(await Sharing.isAvailableAsync())) throw new Error(i18n.t('common.export.shareUnavailable'));
  await Sharing.shareAsync(file.uri, {
    mimeType: 'text/csv',
    UTI: 'public.comma-separated-values-text',
    dialogTitle,
  });
}
