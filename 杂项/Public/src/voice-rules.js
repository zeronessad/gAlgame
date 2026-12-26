export const voiceDefaults = { autoVoice: false, autoUser: false, background: false, stopOnChatChange: true, autoOriginalVoice: true, rules: [] };
export const voiceRoles = [['all', '全部'], ['assistant', '角色'], ['user', '用户'], ['narrator', '旁白']];
export const voiceRuleExamples = [
  { name: '跳过旁白', action: 'exclude', role: 'narrator', pattern: '[\\s\\S]+' },
  { name: '跳过代码块', action: 'exclude', role: 'all', pattern: '```[\\s\\S]*?```' },
  { name: '跳过标签', action: 'exclude', role: 'all', pattern: '<[^>]+>' },
  { name: '只读引号内文字', action: 'include', role: 'all', pattern: '[“「『"]([^”」』"]+)[”」』"]' }
];

export function voiceRegex(pattern) {
  const slash = /^\/(.*)\/([dgimsuvy]*)$/s.exec(pattern);
  const source = slash?.[1] ?? pattern;
  if (!source || source.length > 300) throw new Error('请输入 1–300 字符的匹配表达式');
  return new RegExp(source, [...new Set((slash?.[2] || '') + 'g')].filter(flag => flag !== 'y').join(''));
}

export function filterSpokenText(value, role, rules = []) {
  let result = String(value ?? '').slice(0, 8000);
  for (const rule of rules) {
    if (rule.enabled === false || rule.role !== 'all' && rule.role !== role) continue;
    let regex;
    try { regex = voiceRegex(rule.pattern); } catch { continue; }
    if (rule.action === 'include') result = [...result.matchAll(regex)].map(match => match[1] ?? match[0]).join(' ');
    else result = result.replace(regex, '');
  }
  return result.trim();
}
