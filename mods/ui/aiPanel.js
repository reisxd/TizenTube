import { t } from 'i18next';
import { filterStatus, toggleAllowed, updateLists } from '../features/aiChannelFilter.js';
import { buttonItem, overlayPanelItemListRenderer, showModal, showToast } from './ytUI.js';

const label = (key, values) => t('settings.options.aiChannelFilter.' + key, values);

export default function aiPanel({menuId, selectedIndex, toggle, refresh}, update) {
  const lists = menuId === 'tt-ai-lists';
  if (!lists && toggle) toggleAllowed(toggle);
  if (lists && refresh) {
    updateLists(true).then(() => showToast(label('lists'), label(filterStatus().state)));
  }
  const info = filterStatus();
  const rows = [];
  function add(title, subtitle, icon, action = {}) {
    rows.push(buttonItem({title, subtitle}, {icon}, [{
      customAction: {action: 'OPTIONS_SHOW', parameters: {menuId, update:true, selectedIndex:rows.length, ...action}}
    }]));
  }
  if (lists) {
    const time = info.updated && new Date(info.updated).toLocaleString();
    add(label(info.state), time ? label('last',{time}) : label('never'), 'INFO');
    if (info.state !== 'off' && info.state !== 'loading') add(label('refresh'), label('check'), 'REFRESH', {refresh:true});
    add(label('counts',{daily:info.daily,total:info.total}), label('scope'), 'VISIBILITY_OFF');
  } else {
    for (const {key,label:name,handle} of info.allowed) add(label('remove',{name}),handle,'CHECK_BOX',{toggle:key});
    for (const {key,label:name,handle} of info.recent) add(label('allow',{name}),handle,'CHECK_BOX_OUTLINE_BLANK',{toggle:key});
    if (!rows.length) add(label('empty'), '', 'INFO');
  }
  const header = {title:label(lists ? 'lists' : 'exceptions'), subtitle:label(lists ? 'help' : 'guide')};
  showModal(header, overlayPanelItemListRenderer(rows, Math.min(selectedIndex || 0, rows.length - 1)), menuId, update);
}
