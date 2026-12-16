/** 首页分类行与滚动后的标题栏菜单共用分类顺序和名称。 */
import {
  STORE_SEARCH_TAB,
  STORE_THEME_PRIMARY
} from '../common/Constants';
import { NAV_H_PADDING } from '../utils/NavTitleStyle';

/** 单个分类 chip 的展示模型（文案 + tab key） */
export interface CategoryChipUi {
  /** tab key：与 HomePage 内容分支、STORE_SEARCH_TAB 取值一致 */
  key: string;
  /** chip 文案 */
  title: string;
}

export const HOME_CATEGORY_CHIPS: CategoryChipUi[] = [
  { key: 'recommend', title: '推荐' },
  { key: 'recent', title: '最近播放' },
  { key: 'netease', title: '热门歌单' },
  { key: 'pinned', title: '自选歌单' },
  { key: 'ranking', title: '热歌榜' },
  { key: 'center', title: '音乐中心' }
];

@Component
export struct HomeCategoryChips {
  /** 双向：chip 选中 ↔ HomePage 内容分支（AppStorage 共享） */
  @StorageLink(STORE_SEARCH_TAB) tab: string = 'recommend';
  /** 主题色主色：选中标记跟随切色刷新 */
  @StorageProp(STORE_THEME_PRIMARY) themePrimary: string = '#FB7299';

  /** chip 是否选中（tab key 比对；非法值不命中任何 chip） */
  private isSelected(item: CategoryChipUi): boolean {
    return this.tab === item.key;
  }

  // 主分类只保留文字和选中短线，与下方歌单分类的小按钮区分。
  @Builder
  private CategoryChip(item: CategoryChipUi) {
    Column({ space: 5 }) {
      Text(item.title)
        .fontSize(14)
        .lineHeight(20)
        .maxLines(1)
        .fontWeight(this.isSelected(item) ? FontWeight.Bold : FontWeight.Normal)
        .fontColor(this.isSelected(item) ? $r('app.color.text_primary') : $r('app.color.text_secondary'))
      Row()
        .width(18)
        .height(3)
        .borderRadius(2)
        .backgroundColor(this.isSelected(item) ? this.themePrimary : Color.Transparent)
    }
    .height(44)
    .padding({ top: 12, left: 9, right: 9 })
    .alignItems(HorizontalAlign.Center)
    .accessibilityGroup(true)
    .accessibilityText(item.title + (this.isSelected(item) ? '，已选中' : ''))
    .onClick((): void => { this.tab = item.key; })
  }

  build() {
    Scroll() {
      Row() {
        ForEach(
          HOME_CATEGORY_CHIPS,
          (item: CategoryChipUi): void => {
            this.CategoryChip(item)
          },
          (item: CategoryChipUi): string => `chip_${item.key}`
        )
      }
      .padding({ left: NAV_H_PADDING - 5, right: NAV_H_PADDING - 5 })
    }
    .scrollBar(BarState.Off)
    .scrollable(ScrollDirection.Horizontal)
    .width('100%')
    .align(Alignment.Start)
    .padding({ top: 2, bottom: 4 })
  }
}
