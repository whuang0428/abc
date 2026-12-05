export type Theme = 'animals' | 'fruit' | 'colors';

export interface Word {
  id: string;
  english: string;
  chinese: string;
  ipa: string;
  theme: Theme;
  image: string;
  audio: string;
  accent?: 'en-US';
  ipaSource?: string;
}

export interface Level {
  id: number;
  title: string;
  theme: Theme;
  wordIds: string[];
  waves: number;
}

// Broad American IPA. The /r/ sound is consistently written /ɹ/; American
// /i, u/ do not carry a redundant vowel-length mark. Actual recording variants
// are retained (for example mango /eɪ/ and orange /oɹ/), not silently anglicised.
const ENTRIES: Array<[string, string, string, Theme]> = [
  ['cat', '猫', '/kæt/', 'animals'],
  ['dog', '狗', '/dɑɡ/', 'animals'],
  ['rabbit', '兔子', '/ˈɹæbɪt/', 'animals'],
  ['fish', '鱼', '/fɪʃ/', 'animals'],
  ['duck', '鸭子', '/dʌk/', 'animals'],
  ['cow', '奶牛', '/kaʊ/', 'animals'],
  ['pig', '猪', '/pɪɡ/', 'animals'],
  ['sheep', '绵羊', '/ʃip/', 'animals'],
  ['horse', '马', '/hoɹs/', 'animals'],
  ['panda', '熊猫', '/ˈpændə/', 'animals'],
  ['apple', '苹果', '/ˈæpəl/', 'fruit'],
  ['banana', '香蕉', '/bəˈnænə/', 'fruit'],
  ['pear', '梨', '/pɛɹ/', 'fruit'],
  ['grape', '葡萄', '/ɡɹeɪp/', 'fruit'],
  ['peach', '桃子', '/pitʃ/', 'fruit'],
  ['mango', '芒果', '/ˈmeɪŋɡoʊ/', 'fruit'],
  ['lemon', '柠檬', '/ˈlɛmən/', 'fruit'],
  ['strawberry', '草莓', '/ˈstɹɑˌbɛɹi/', 'fruit'],
  ['watermelon', '西瓜', '/ˈwɑtɚˌmɛlən/', 'fruit'],
  ['pineapple', '菠萝', '/ˈpaɪnˌæpəl/', 'fruit'],
  ['red', '红色', '/ɹɛd/', 'colors'],
  ['blue', '蓝色', '/blu/', 'colors'],
  ['yellow', '黄色', '/ˈjɛloʊ/', 'colors'],
  ['green', '绿色', '/ɡɹin/', 'colors'],
  ['pink', '粉色', '/pɪŋk/', 'colors'],
  ['orange', '橙色', '/ˈoɹəndʒ/', 'colors'],
  ['purple', '紫色', '/ˈpɝpəl/', 'colors'],
  ['brown', '棕色', '/bɹaʊn/', 'colors'],
  ['black', '黑色', '/blæk/', 'colors'],
  ['white', '白色', '/waɪt/', 'colors'],
];

const WAV_WORDS = new Set(['lemon', 'pink', 'orange']);

export const WORDS: Word[] = ENTRIES.map(([id, chinese, ipa, theme]) => ({
  id,
  english: id,
  chinese,
  ipa,
  theme,
  image: `assets/words/${id}.svg`,
  audio: `audio/${id}.${WAV_WORDS.has(id) ? 'wav' : 'ogg'}`,
  accent: 'en-US',
  ipaSource: `https://en.wiktionary.org/wiki/${id}#Pronunciation`,
}));

export const LEVELS: Level[] = [
  { id: 1, title: '动物伙伴', theme: 'animals', wordIds: ['cat', 'dog', 'rabbit', 'fish', 'duck'], waves: 4 },
  { id: 2, title: '更多动物', theme: 'animals', wordIds: ['cow', 'pig', 'sheep', 'horse', 'panda'], waves: 4 },
  { id: 3, title: '水果篮子', theme: 'fruit', wordIds: ['apple', 'banana', 'pear', 'grape', 'peach'], waves: 5 },
  { id: 4, title: '更多水果', theme: 'fruit', wordIds: ['mango', 'lemon', 'strawberry', 'watermelon', 'pineapple'], waves: 5 },
  { id: 5, title: '基础颜色', theme: 'colors', wordIds: ['red', 'blue', 'yellow', 'green', 'pink'], waves: 6 },
  { id: 6, title: '更多颜色', theme: 'colors', wordIds: ['orange', 'purple', 'brown', 'black', 'white'], waves: 6 },
];
