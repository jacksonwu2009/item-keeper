import { useFocusEffect, useNavigation } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { subscribeDataChanged } from '../lib/dataEvents';
import { queueAfterSplash } from '../lib/splash';

/**
 * 页面回到前台时重新加载数据（从详情页改完库存返回列表时能看到新数字）；
 * 别处延后提交的修改（比如离开页面时才真正执行的删除）提交后也会重新加载。
 * 预先建好、还没显示过的页面（手机上五个标签页启动时一起建好）挂上时先读一次，切过去时数据已经在；显示出来时照常再读一次。
 * 这一次等开屏完全收好再读，几个页面排队一页一页读（lib/splash.ts 的 queueAfterSplash）：冷启动时别和首页、开屏淡出抢；
 * 排到之前已经切到这一页（读过了）或者页面关了，就不再读。
 * 收到「数据变了」时只有在前台的页面马上重读；不在前台的（别的标签页、被上面一页盖住的）先不读，
 * 回到前台时本来就会重读一次（等于回到前台才读），不用每个已挂上的页面都跟着全量读一遍。
 * 返回 [数据, 手动刷新, 读到过没有, 局部更新]。loader 需要用 useCallback 包好。
 * 局部更新：页面自己改了一小块（比如盘点页记了一项，只重读那一项）时用，按上一份数据算出新的一份；
 * 这时还在读的整页数据（读的可能是改之前的）作废，不会盖掉刚改的。
 * initialLoaded：initial 已经是读好的数据（比如入口按下时就读好了，见 lib/pageReads），一开始就算读到过，不放占位；照样会读一遍。
 */
export function useFocusData<T>(
  loader: () => Promise<T>,
  initial: T,
  initialLoaded = false,
): [T, () => Promise<void>, boolean, (update: (previous: T) => T) => void] {
  const [data, setData] = useState<T>(initial);
  const [loaded, setLoaded] = useState(initialLoaded);
  const generation = useRef(0);
  const navigation = useNavigation();
  const mountLoadChecked = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // 读完才改状态（都在回调里）：挂上时的 useEffect 里也能直接调
  const reload = useCallback((): Promise<void> => {
    const current = ++generation.current;
    return loader().then((next) => {
      if (current !== generation.current) return;
      setData(next);
      setLoaded(true);
    });
  }, [loader]);

  const latestReload = useRef(reload);
  useEffect(() => {
    latestReload.current = reload;
  }, [reload]);

  const update = useCallback((change: (previous: T) => T) => {
    generation.current += 1;
    setData(change);
  }, []);

  // 挂上时不在前台（预先建好的标签页）：等开屏收好、排到了再读一次。在前台的交给下面的 useFocusEffect，不重复读
  useEffect(() => {
    if (mountLoadChecked.current) return;
    mountLoadChecked.current = true;
    if (navigation.isFocused()) return;
    const queuedAt = generation.current;
    queueAfterSplash(() => {
      if (!mounted.current || generation.current !== queuedAt) return Promise.resolve();
      // 排队期间读法可能变了（比如换了办公点），用最新的
      return latestReload.current().catch(() => setLoaded(true));
    });
  }, [navigation, reload]);

  useFocusEffect(
    useCallback(() => {
      reload().catch(() => setLoaded(true));
    }, [reload]),
  );

  useEffect(
    () =>
      subscribeDataChanged(() => {
        // 不在前台：先不读。回到前台时上面的 useFocusEffect 一定会重读一次，读到的就是变了以后的
        if (!navigation.isFocused()) return;
        reload().catch(() => undefined);
      }),
    [navigation, reload],
  );

  return [data, reload, loaded, update];
}
