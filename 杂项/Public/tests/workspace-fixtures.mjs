import { validateCharacter, validateWorld } from '../src/engine.js';

export const characterFixture = validateCharacter({ id: 'test-character', name: '测试角色', age: 22,
  appearance: '银色短发', tags: 'silver wavy short hair', portrait: 'data:image/png;base64,TEST',
  reference: 'data:image/png;base64,TEST' });

export const secondCharacter = validateCharacter({ id: 'second-character', name: '测试角色二' });

export const worldFixture = validateWorld({
  schema: 'yume/1', type: 'world', name: '测试世界', background: '测试背景',
  entries: [
    { name: '玻璃棱镜与记忆税', content: '透过蓝玻璃棱镜可见文字。', keys: ['棱镜'], alwaysOn: false },
    { name: '白鸦号事件', content: '一条独立条目。', keys: ['白鸦号'], alwaysOn: false }
  ],
  initialFlags: { sync: 0, truth: 0, erasure: 0 },
  endings: [
    { id: 'dawn-escape', title: '测试结局一', mode: 'all', conditions: [{ flag: 'sync', op: '>=', value: 3 }, { flag: 'truth', op: '>=', value: 2 }] },
    { id: 'nameless-morning', title: '测试结局二', mode: 'all', conditions: [{ flag: 'erasure', op: '>=', value: 2 }] }
  ]
});

export const testRegex = [
  { scriptName: '测试状态', findRegex: '/<status>([\\s\\S]*?)<\\/status>/gi', replaceString: '<vn-card>状态监测 · {{char}} $1</vn-card>', placement: [2], markdownOnly: true },
  { scriptName: '测试折叠', findRegex: '/<think>([\\s\\S]*?)<\\/think>/gi', replaceString: '<details class="vn-thought"><summary>内心独白</summary>$1</details>', placement: [2], markdownOnly: true }
];
