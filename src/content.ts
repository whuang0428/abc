export const THEMES = {
  animals: '动物', fruit: '水果', colors: '颜色', food: '食物与饮品',
  body: '身体', clothes: '衣物', school: '学校用品', home: '家居',
  transport: '交通', nature: '自然', numbers: '数字', actions: '常用动作',
} as const;
export type Theme = keyof typeof THEMES;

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
  rows: 3 | 5;
  totalZombies: number;
  spawnInterval: number;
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
  ['bread', '面包', '/bɹɛd/', 'food'],
  ['rice', '米饭', '/ɹaɪs/', 'food'],
  ['egg', '鸡蛋', '/ɛɡ/', 'food'],
  ['milk', '牛奶', '/mɪlk/', 'food'],
  ['water', '水', '/ˈwɔtɚ/', 'food'],
  ['juice', '果汁', '/dʒus/', 'food'],
  ['cake', '蛋糕', '/keɪk/', 'food'],
  ['cheese', '奶酪', '/tʃiz/', 'food'],
  ['soup', '汤', '/sup/', 'food'],
  ['noodles', '面条', '/ˈnudəlz/', 'food'],
  ['head', '头', '/hɛd/', 'body'],
  ['eye', '眼睛', '/aɪ/', 'body'],
  ['ear', '耳朵', '/ɪɹ/', 'body'],
  ['nose', '鼻子', '/noʊz/', 'body'],
  ['mouth', '嘴巴', '/maʊθ/', 'body'],
  ['hand', '手', '/hænd/', 'body'],
  ['arm', '手臂', '/ɑɹm/', 'body'],
  ['leg', '腿', '/lɛɡ/', 'body'],
  ['foot', '脚', '/fʊt/', 'body'],
  ['hair', '头发', '/hɛɹ/', 'body'],
  ['shirt', '衬衫', '/ʃɝt/', 'clothes'],
  ['coat', '外套', '/koʊt/', 'clothes'],
  ['dress', '连衣裙', '/dɹɛs/', 'clothes'],
  ['skirt', '短裙', '/skɝt/', 'clothes'],
  ['hat', '帽子', '/hæt/', 'clothes'],
  ['shoe', '鞋子', '/ʃu/', 'clothes'],
  ['sock', '袜子', '/sɑk/', 'clothes'],
  ['pants', '长裤', '/pænts/', 'clothes'],
  ['sweater', '毛衣', '/ˈswɛtɚ/', 'clothes'],
  ['glove', '手套', '/ɡlʌv/', 'clothes'],
  ['book', '书', '/bʊk/', 'school'],
  ['pen', '钢笔', '/pɛn/', 'school'],
  ['pencil', '铅笔', '/ˈpɛnsəl/', 'school'],
  ['bag', '书包', '/bæɡ/', 'school'],
  ['desk', '书桌', '/dɛsk/', 'school'],
  ['chair', '椅子', '/tʃɛɹ/', 'school'],
  ['ruler', '尺子', '/ˈɹulɚ/', 'school'],
  ['glue', '胶水', '/ɡlu/', 'school'],
  ['paper', '纸', '/ˈpeɪpɚ/', 'school'],
  ['crayon', '蜡笔', '/ˈkɹeɪɑn/', 'school'],
  ['bed', '床', '/bɛd/', 'home'],
  ['door', '门', '/dɔɹ/', 'home'],
  ['window', '窗户', '/ˈwɪndoʊ/', 'home'],
  ['table', '桌子', '/ˈteɪbəl/', 'home'],
  ['lamp', '台灯', '/læmp/', 'home'],
  ['sofa', '沙发', '/ˈsoʊfə/', 'home'],
  ['clock', '时钟', '/klɑk/', 'home'],
  ['cup', '杯子', '/kʌp/', 'home'],
  ['key', '钥匙', '/ki/', 'home'],
  ['phone', '电话', '/foʊn/', 'home'],
  ['car', '小汽车', '/kɑɹ/', 'transport'],
  ['bus', '公共汽车', '/bʌs/', 'transport'],
  ['bike', '自行车', '/baɪk/', 'transport'],
  ['train', '火车', '/tɹeɪn/', 'transport'],
  ['plane', '飞机', '/pleɪn/', 'transport'],
  ['boat', '小船', '/boʊt/', 'transport'],
  ['ship', '轮船', '/ʃɪp/', 'transport'],
  ['truck', '卡车', '/tɹʌk/', 'transport'],
  ['taxi', '出租车', '/ˈtæksi/', 'transport'],
  ['van', '厢式货车', '/væn/', 'transport'],
  ['sun', '太阳', '/sʌn/', 'nature'],
  ['moon', '月亮', '/mun/', 'nature'],
  ['star', '星星', '/stɑɹ/', 'nature'],
  ['cloud', '云', '/klaʊd/', 'nature'],
  ['rain', '雨', '/ɹeɪn/', 'nature'],
  ['snow', '雪', '/snoʊ/', 'nature'],
  ['tree', '树', '/tɹi/', 'nature'],
  ['flower', '花', '/ˈflaʊɚ/', 'nature'],
  ['leaf', '树叶', '/lif/', 'nature'],
  ['river', '河流', '/ˈɹɪvɚ/', 'nature'],
  ['one', '一', '/wʌn/', 'numbers'],
  ['two', '二', '/tu/', 'numbers'],
  ['three', '三', '/θɹi/', 'numbers'],
  ['four', '四', '/fɔɹ/', 'numbers'],
  ['five', '五', '/faɪv/', 'numbers'],
  ['six', '六', '/sɪks/', 'numbers'],
  ['seven', '七', '/ˈsɛvən/', 'numbers'],
  ['eight', '八', '/eɪt/', 'numbers'],
  ['nine', '九', '/naɪn/', 'numbers'],
  ['ten', '十', '/tɛn/', 'numbers'],
  ['eat', '吃', '/it/', 'actions'],
  ['drink', '喝', '/dɹɪŋk/', 'actions'],
  ['run', '跑', '/ɹʌn/', 'actions'],
  ['walk', '走', '/wɔk/', 'actions'],
  ['jump', '跳', '/dʒʌmp/', 'actions'],
  ['sit', '坐', '/sɪt/', 'actions'],
  ['sleep', '睡觉', '/slip/', 'actions'],
  ['read', '读', '/ɹid/', 'actions'],
  ['write', '写', '/ɹaɪt/', 'actions'],
  ['swim', '游泳', '/swɪm/', 'actions'],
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

const LEVEL_TITLES = [
  '动物伙伴', '更多动物', '水果篮子', '更多水果', '基础颜色', '更多颜色',
  '美味食物', '更多食物', '认识身体', '更多身体部位', '穿好衣服', '更多衣物',
  '我的书包', '更多学习用品', '温暖的家', '家中小物', '出发旅行', '更多交通工具',
  '天空和天气', '自然花园', '数一数', '再数一数', '动起来', '每天的动作',
];

export const PRESSURE_LEVELS: Pick<Level, 'rows' | 'totalZombies' | 'spawnInterval'>[] = [
  { rows: 3, totalZombies: 8, spawnInterval: 20 },
  { rows: 5, totalZombies: 10, spawnInterval: 19 },
  { rows: 5, totalZombies: 11, spawnInterval: 18 },
  { rows: 5, totalZombies: 12, spawnInterval: 17 },
  { rows: 5, totalZombies: 13, spawnInterval: 16 },
  { rows: 5, totalZombies: 14, spawnInterval: 15 },
];

export const LEVELS: Level[] = LEVEL_TITLES.map((title, index) => ({
  id: index + 1,
  title,
  theme: WORDS[index * 5].theme,
  wordIds: WORDS.slice(index * 5, index * 5 + 5).map(word => word.id),
  ...PRESSURE_LEVELS[Math.min(index, PRESSURE_LEVELS.length - 1)],
}));
