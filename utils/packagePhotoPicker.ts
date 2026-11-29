export const PACKAGE_PICKER_PAGE_SIZE=5;

export function packagePickerPage<T>(choices:readonly T[], page:number) {
  const start=Math.max(0,Math.floor(page))*PACKAGE_PICKER_PAGE_SIZE;
  const options=choices.slice(start,start+PACKAGE_PICKER_PAGE_SIZE);
  return {options,hasMore:start+options.length<choices.length};
}
