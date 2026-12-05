"""Generate the game's original, editable, grid-aligned pixel illustrations.

Every visible shape is a rectangle or an orthogonal polygon.  No external
images, fonts, scripts, filters, or downloaded artwork are used.
"""
from pathlib import Path
from math import sqrt
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1] / 'public' / 'assets'
DARK = '#26384b'
WHITE = '#fff6df'
GREEN = '#71b845'
LIGHT_GREEN = '#a8d65a'
DEEP_GREEN = '#397c49'
GOLD = '#ffc94c'
PINK = '#f58fa0'


class Art:
    def __init__(self, name, width=64, height=64):
        self.name, self.width, self.height = name, width, height
        self.parts = []

    def rect(self, x, y, w, h, color, opacity=None):
        extra = f' opacity="{opacity}"' if opacity is not None else ''
        self.parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{color}"{extra}/>')

    def poly(self, points, color):
        if points[-1][0] != points[0][0] and points[-1][1] != points[0][1]:
            points = [*points, (points[0][0], points[-1][1])]
        self.parts.append(f'<polygon points="{" ".join(f"{x},{y}" for x,y in points)}" fill="{color}"/>')

    def oval(self, x, y, w, h, color, step=2):
        # Scanline pixel ellipse; the edges always remain on the pixel grid.
        for yy in range(0, h, step):
            v = (yy + step/2 - h/2) / (h/2)
            half = sqrt(max(0, 1-v*v)) * w/2
            inset = max(0, round((w/2-half)/step)*step)
            if w - inset*2 > 0:
                self.rect(x+inset, y+yy, w-inset*2, min(step, h-yy), color)

    def bubble(self, x, y, w, h, color, highlight=None, shadow=None):
        self.oval(x, y, w, h, DARK)
        self.oval(x+2, y+2, w-4, h-4, color)
        if shadow:
            self.oval(x+w//2, y+h//2, w//2-2, h//2-2, shadow)
        if highlight:
            self.rect(x+w//4, y+h//4, max(2,w//4//2*2), 4, highlight)

    def eye(self, x, y, size=4):
        self.rect(x, y, size, size, DARK)
        if size >= 4:
            self.rect(x, y, 2, 2, WHITE)

    def shadow(self):
        self.oval(12, 56, 40, 4, '#405064')

    def save(self, relative):
        p = ROOT / relative
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.width} {self.height}" width="{self.width}" height="{self.height}" shape-rendering="crispEdges" role="img"><title>{escape(self.name)}</title>{"".join(self.parts)}</svg>\n')


def cat():
    a=Art('Cat')
    a.poly([(10,28),(10,10),(16,10),(16,14),(22,14),(22,20),(42,20),(42,14),(48,14),(48,10),(54,10),(54,38),(50,38),(50,50),(44,50),(44,54),(20,54),(20,50),(14,50),(14,38),(10,38)], DARK)
    a.rect(14,16,6,18,'#e5a04e'); a.rect(44,16,6,18,'#e5a04e')
    a.rect(16,20,4,8,PINK); a.rect(44,20,4,8,PINK)
    a.oval(12,22,40,30,'#eda855'); a.oval(16,36,32,16,'#ffd795')
    a.rect(26,22,4,8,'#b8753d'); a.rect(34,22,4,8,'#b8753d')
    a.eye(20,32); a.eye(40,32)
    a.rect(28,40,8,4,'#b46b66'); a.rect(30,44,4,4,DARK)
    for x in (6,46): a.rect(x,40,12,2,DARK); a.rect(x,46,12,2,DARK)
    return a


def dog():
    a=Art('Dog')
    a.bubble(8,12,18,40,'#905c42', '#bc8658')
    a.bubble(38,12,18,40,'#905c42', '#bc8658')
    a.bubble(16,14,32,40,'#d4a16a','#f6d39b')
    a.oval(18,36,28,18,'#fff0d1')
    a.oval(34,22,10,14,'#9f6d49')
    a.eye(22,28); a.eye(38,28)
    a.rect(28,38,8,6,DARK); a.rect(30,44,4,4,DARK)
    a.rect(30,48,6,8,PINK); a.rect(32,48,2,6,'#cc637c')
    return a


def rabbit():
    a=Art('Rabbit')
    a.bubble(16,4,12,32,'#f8eadb'); a.bubble(36,4,12,32,'#f8eadb')
    a.rect(20,10,4,18,PINK); a.rect(40,10,4,18,PINK)
    a.bubble(12,26,40,32,'#f8eadb',WHITE)
    a.oval(14,42,12,10,'#eac8bd'); a.oval(38,42,12,10,'#eac8bd')
    a.eye(22,36); a.eye(38,36)
    a.rect(28,44,8,4,'#db7e8c'); a.rect(30,48,4,6,WHITE)
    a.rect(30,48,2,4,DARK)
    return a


def fish():
    a=Art('Fish')
    a.poly([(4,18),(10,18),(10,22),(16,22),(16,26),(24,26),(24,38),(16,38),(16,42),(10,42),(10,46),(4,46)],DARK)
    a.poly([(6,22),(10,22),(10,26),(16,26),(16,30),(24,30),(24,34),(16,34),(16,38),(10,38),(10,42),(6,42)],'#ec814d')
    a.poly([(26,20),(26,12),(36,12),(36,16),(42,16),(42,24)],DARK)
    a.rect(28,16,6,8,GOLD)
    a.bubble(18,20,40,28,'#f09d43','#ffe091', '#dc663d')
    a.rect(30,24,4,18,'#ffe091'); a.rect(36,24,2,18,'#df713b')
    a.eye(46,28,6); a.rect(54,38,4,2,DARK)
    a.rect(8,8,4,4,'#8cd8df'); a.rect(14,4,4,4,'#8cd8df')
    return a


def duck():
    a=Art('Duck')
    a.poly([(8,32),(4,32),(4,40),(8,40),(8,48),(16,48),(16,52),(44,52),(44,48),(50,48),(50,34)],DARK)
    a.oval(6,30,44,22,'#ffd65b'); a.oval(16,34,24,16,'#ecaf3c')
    a.bubble(30,8,26,28,'#ffe47d','#fff2ad')
    a.rect(50,24,12,8,DARK); a.rect(52,26,10,4,'#f18c42')
    a.eye(44,18)
    a.rect(18,52,4,6,'#d98b39'); a.rect(34,52,4,6,'#d98b39')
    a.rect(14,56,10,4,'#f1a744'); a.rect(32,56,10,4,'#f1a744')
    return a


def cow():
    a=Art('Cow')
    a.rect(16,8,6,12,DARK); a.rect(42,8,6,12,DARK)
    a.rect(18,10,2,8,'#e1bb72'); a.rect(44,10,2,8,'#e1bb72')
    a.bubble(4,20,18,14,'#f1dfca'); a.bubble(42,20,18,14,'#f1dfca')
    a.rect(8,24,10,4,PINK); a.rect(46,24,10,4,PINK)
    a.bubble(14,16,36,40,'#fff3db')
    a.poly([(20,20),(30,20),(30,26),(26,26),(26,32),(18,32),(18,24),(20,24)],'#465163')
    a.eye(22,32); a.eye(38,32)
    a.bubble(16,38,32,18,'#e69fa0','#ffc4b1')
    a.rect(24,44,4,4,'#9f5c69'); a.rect(36,44,4,4,'#9f5c69')
    return a


def pig():
    a=Art('Pig')
    a.poly([(10,28),(10,10),(20,10),(20,16),(44,16),(44,10),(54,10),(54,28)],DARK)
    a.rect(14,14,4,12,'#e88c9d'); a.rect(46,14,4,12,'#e88c9d')
    a.bubble(10,20,44,36,'#f4a0aa','#ffd0bc')
    a.eye(20,30); a.eye(40,30)
    a.bubble(20,38,24,14,'#e57e94','#f8b1af')
    a.rect(26,44,4,4,'#aa546f'); a.rect(36,44,4,4,'#aa546f')
    a.rect(14,40,4,4,'#ed8097'); a.rect(46,40,4,4,'#ed8097')
    return a


def sheep():
    a=Art('Sheep')
    for x,y in [(10,22),(16,12),(28,8),(40,12),(44,24),(38,38),(24,40),(10,34)]: a.bubble(x,y,18,18,'#f6ecd5')
    a.bubble(16,26,32,30,'#777b82','#a7a4a0')
    a.bubble(4,30,16,10,'#85868d'); a.bubble(44,30,16,10,'#85868d')
    a.eye(24,38); a.eye(36,38)
    a.rect(30,46,4,4,DARK)
    for x,y in [(18,16),(28,14),(38,18),(14,24)]: a.oval(x,y,14,12,'#fff8e4')
    return a


def horse():
    a=Art('Horse')
    a.poly([(18,22),(18,6),(24,6),(24,14),(38,14),(38,6),(46,6),(46,24)],DARK)
    a.rect(20,10,4,14,'#bd804b'); a.rect(40,10,4,14,'#bd804b')
    a.bubble(16,18,32,40,'#bd804b','#dda36b')
    a.poly([(22,18),(40,18),(40,22),(36,22),(36,30),(30,30),(30,24),(22,24)],'#694a3e')
    a.rect(30,28,4,16,'#f4ddab')
    a.eye(22,32); a.eye(38,32)
    a.bubble(18,44,28,14,'#e0b283')
    a.rect(24,48,4,4,'#8b5b43'); a.rect(36,48,4,4,'#8b5b43')
    return a


def panda():
    a=Art('Panda')
    a.bubble(8,8,18,20,'#3f4e5f'); a.bubble(38,8,18,20,'#3f4e5f')
    a.bubble(10,18,44,38,'#fff3dc',WHITE)
    a.oval(16,28,14,16,'#3c4b5d'); a.oval(34,28,14,16,'#3c4b5d')
    a.rect(22,32,4,4,WHITE); a.rect(38,32,4,4,WHITE)
    a.rect(28,44,8,4,DARK); a.rect(30,48,4,4,DARK)
    a.rect(16,46,6,4,'#e5b2a4'); a.rect(42,46,6,4,'#e5b2a4')
    return a


def stem(a,x=30,y=8):
    a.rect(x,y,4,12,'#745343')
    a.poly([(x+4,y+2),(x+8,y+2),(x+8,y-2),(x+18,y-2),(x+18,y+4),(x+12,y+4),(x+12,y+8),(x+4,y+8)],DEEP_GREEN)
    a.rect(x+8,y+2,8,2,LIGHT_GREEN)


def apple():
    a=Art('Apple'); stem(a)
    a.poly([(12,20),(20,20),(20,18),(28,18),(28,20),(36,20),(36,18),(44,18),(44,22),(50,22),(50,28),(54,28),(54,44),(50,44),(50,52),(44,52),(44,56),(36,56),(36,54),(28,54),(28,56),(20,56),(20,52),(14,52),(14,44),(10,44),(10,28),(12,28)],DARK)
    a.oval(12,20,40,34,'#e85b52'); a.oval(28,26,22,26,'#cf4648')
    a.rect(18,26,6,10,'#ff9b77'); a.rect(20,24,8,4,'#ffb38b')
    return a


def banana():
    a=Art('Banana')
    pts=[(44,8),(54,8),(54,22),(50,22),(50,34),(46,34),(46,42),(40,42),(40,48),(32,48),(32,52),(20,52),(20,50),(12,50),(12,46),(8,46),(8,40),(6,40),(6,32),(12,32),(12,36),(20,36),(20,38),(28,38),(28,34),(34,34),(34,28),(40,28),(40,18),(44,18)]
    a.poly(pts,DARK)
    a.poly([(46,12),(50,12),(50,22),(46,22),(46,32),(42,32),(42,40),(36,40),(36,46),(28,46),(28,48),(18,48),(18,46),(12,46),(12,42),(10,42),(10,36),(12,36),(12,40),(24,40),(24,42),(32,42),(32,38),(38,38),(38,32),(42,32),(42,22),(46,22)],GOLD)
    a.poly([(44,18),(48,18),(48,28),(44,28),(44,36),(40,36),(40,42),(34,42),(34,46),(20,46),(20,44),(30,44),(30,40),(36,40),(36,34),(40,34),(40,24),(44,24)],'#ffe790')
    a.rect(46,8,8,6,'#705547'); a.rect(8,34,4,6,'#916a45')
    return a


def pear():
    a=Art('Pear'); stem(a,30,6)
    a.bubble(22,16,20,28,'#b4cf56','#e0ec88')
    a.bubble(12,30,42,28,'#b4cf56','#e0ec88','#8da748')
    a.rect(22,28,18,12,'#b4cf56'); a.rect(20,38,6,10,'#dfec8b')
    a.rect(38,42,2,2,'#7f9549'); a.rect(44,46,2,2,'#7f9549'); a.rect(32,50,2,2,'#7f9549')
    return a


def grape():
    a=Art('Grape'); stem(a,30,6)
    for x,y in [(18,18),(32,18),(12,28),(26,28),(40,28),(20,40),(34,40),(28,50)]:
        a.bubble(x,y,16,14,'#8e63bd','#c897e1','#664d9d')
    return a


def peach():
    a=Art('Peach'); stem(a,30,8)
    a.bubble(10,20,44,36,'#ef9c78','#ffcda0','#dd795e')
    a.rect(30,24,2,8,'#ca715b'); a.rect(32,32,2,12,'#ca715b'); a.rect(30,44,2,8,'#ca715b')
    a.rect(18,28,6,6,'#ffe0b4')
    return a


def mango():
    a=Art('Mango'); stem(a,36,6)
    a.poly([(28,16),(42,16),(42,20),(48,20),(48,28),(52,28),(52,42),(48,42),(48,50),(42,50),(42,54),(22,54),(22,50),(14,50),(14,44),(10,44),(10,34),(14,34),(14,26),(20,26),(20,20),(28,20)],DARK)
    a.oval(14,20,36,32,'#f4b24d'); a.oval(30,22,18,26,'#ec8645')
    a.rect(20,30,6,12,'#ffdb70'); a.rect(24,24,6,6,'#ffe48a')
    a.rect(38,18,6,6,'#c0b150')
    return a


def lemon():
    a=Art('Lemon')
    a.rect(4,28,8,12,DARK); a.rect(52,28,8,12,DARK)
    a.bubble(8,16,48,36,'#f5d65b','#fff3a2','#dcb847')
    a.rect(6,30,6,8,'#f5d65b'); a.rect(52,30,6,8,'#f5d65b')
    for x,y in [(32,38),(40,30),(44,40),(26,42)]: a.rect(x,y,2,2,'#d9b74a')
    return a


def strawberry():
    a=Art('Strawberry')
    a.poly([(14,18),(50,18),(50,24),(54,24),(54,36),(50,36),(50,42),(44,42),(44,48),(38,48),(38,54),(26,54),(26,50),(20,50),(20,44),(14,44),(14,36),(10,36),(10,24),(14,24)],DARK)
    a.poly([(16,20),(48,20),(48,26),(52,26),(52,34),(48,34),(48,40),(42,40),(42,46),(36,46),(36,52),(28,52),(28,48),(22,48),(22,42),(16,42),(16,34),(12,34),(12,26),(16,26)],'#e75d62')
    a.rect(16,26,8,10,'#ff9290')
    a.poly([(12,16),(24,16),(24,10),(30,10),(30,6),(36,6),(36,12),(42,12),(42,16),(52,16),(52,22),(40,22),(40,26),(32,26),(32,20),(26,20),(26,26),(20,26),(20,22),(12,22)],DEEP_GREEN)
    a.rect(24,16,16,4,LIGHT_GREEN)
    for x,y in [(26,30),(38,30),(18,36),(32,38),(44,36),(28,46),(38,44)]: a.rect(x,y,2,4,'#ffe69b')
    return a


def watermelon():
    a=Art('Watermelon')
    a.poly([(6,12),(58,12),(58,24),(54,24),(54,32),(50,32),(50,40),(44,40),(44,46),(38,46),(38,52),(26,52),(26,48),(20,48),(20,42),(14,42),(14,34),(10,34),(10,24),(6,24)],DARK)
    a.poly([(8,14),(56,14),(56,24),(52,24),(52,32),(48,32),(48,38),(42,38),(42,44),(36,44),(36,50),(28,50),(28,46),(22,46),(22,40),(16,40),(16,32),(12,32),(12,24),(8,24)],DEEP_GREEN)
    a.poly([(10,14),(54,14),(54,22),(50,22),(50,30),(46,30),(46,36),(40,36),(40,42),(34,42),(34,46),(28,46),(28,42),(24,42),(24,36),(18,36),(18,30),(14,30),(14,22),(10,22)],LIGHT_GREEN)
    a.poly([(12,14),(52,14),(52,22),(48,22),(48,28),(44,28),(44,34),(38,34),(38,40),(30,40),(30,38),(26,38),(26,32),(20,32),(20,26),(16,26),(16,20),(12,20)],'#f27479')
    a.rect(16,16,32,4,'#ff9c95')
    for x,y in [(20,22),(30,18),(40,22),(30,30),(38,30)]: a.rect(x,y,2,4,DARK)
    return a


def pineapple():
    a=Art('Pineapple')
    a.poly([(24,26),(14,26),(14,16),(10,16),(10,10),(18,10),(18,14),(24,14),(24,4),(30,4),(30,10),(34,10),(34,2),(40,2),(40,14),(46,14),(46,10),(54,10),(54,16),(48,16),(48,22),(42,22),(42,28)],DEEP_GREEN)
    a.rect(28,10,4,16,LIGHT_GREEN); a.rect(40,16,6,4,GREEN)
    a.bubble(16,24,32,36,'#edb24b','#ffe08a','#d28b3e')
    for y in range(30,56,8):
        for x in range(20+(4 if y%16==6 else 0),44,8):
            a.rect(x,y,4,2,'#bd7b38'); a.rect(x+2,y+2,2,2,'#bd7b38')
    return a


def color_ball(name, color, shade, highlight):
    a=Art(name.title())
    a.bubble(10,10,44,44,color,highlight)
    a.poly([(48,26),(52,26),(52,40),(48,40),(48,46),(42,46),(42,50),(28,50),(28,46),(40,46),(40,42),(46,42),(46,34),(48,34)],shade)
    a.rect(20,18,10,4,highlight); a.rect(16,22,4,8,highlight)
    a.rect(44,54,6,4,color); a.rect(52,48,4,4,color)
    return a


def shooter():
    a=Art('Bean shooter')
    a.rect(28,30,8,26,DARK); a.rect(30,30,4,24,GREEN)
    a.poly([(30,46),(22,46),(22,42),(10,42),(10,50),(14,50),(14,54),(30,54)],DEEP_GREEN)
    a.rect(14,44,10,4,LIGHT_GREEN)
    a.poly([(34,48),(42,48),(42,44),(54,44),(54,52),(48,52),(48,56),(34,56)],DEEP_GREEN)
    a.rect(40,48,10,4,GREEN)
    a.bubble(10,8,36,30,GREEN,LIGHT_GREEN,'#4b9449')
    a.rect(36,18,20,18,DARK); a.rect(36,20,18,14,GREEN)
    a.bubble(48,16,12,22,'#8fcb4c')
    a.rect(54,22,4,10,'#2d6850')
    a.eye(24,16,6); a.rect(20,28,6,4,'#93cf58')
    a.oval(12,56,42,4,DEEP_GREEN)
    return a


def sunflower():
    a=Art('Sun flower')
    a.rect(30,30,6,28,DARK); a.rect(32,32,2,24,GREEN)
    a.poly([(30,48),(22,48),(22,44),(12,44),(12,50),(18,50),(18,54),(30,54)],DEEP_GREEN)
    a.rect(18,46,8,4,LIGHT_GREEN)
    a.poly([(34,50),(42,50),(42,46),(52,46),(52,52),(44,52),(44,56),(34,56)],DEEP_GREEN)
    for x,y in [(24,2),(10,10),(38,10),(6,22),(42,22),(14,34),(34,34)]: a.bubble(x,y,16,16,'#f5bf42','#ffdf71')
    a.bubble(16,12,32,30,'#b87842','#e3a259')
    a.rect(20,20,24,14,'#d6984c')
    a.eye(24,22); a.eye(36,22)
    a.rect(26,30,12,2,DARK); a.rect(28,32,8,2,DARK)
    a.rect(20,28,4,4,'#ec9e58'); a.rect(40,28,4,4,'#ec9e58')
    return a


def wall():
    a=Art('Walnut guardian')
    a.bubble(12,8,40,50,'#b7804c','#deb477','#916444')
    a.poly([(20,14),(24,14),(24,20),(22,20),(22,26),(18,26),(18,34),(16,34),(16,24),(20,24)],'#936442')
    a.poly([(42,18),(46,18),(46,30),(42,30),(42,36),(46,36),(46,48),(42,48),(42,40),(38,40),(38,30),(42,30)],'#936442')
    a.eye(22,30,6); a.eye(36,30,6)
    a.rect(28,42,10,2,DARK); a.rect(30,44,6,2,DARK)
    a.rect(20,40,4,4,'#d99b66'); a.rect(42,40,4,4,'#d99b66')
    return a


def zombie():
    a=Art('Goofy garden zombie',64,80)
    a.rect(22,56,10,18,DARK); a.rect(38,56,10,18,DARK)
    a.rect(24,56,6,14,'#71609d'); a.rect(40,56,6,14,'#71609d')
    a.rect(18,70,14,8,DARK); a.rect(36,70,16,8,DARK)
    a.rect(18,70,12,4,'#766458'); a.rect(36,70,14,4,'#766458')
    a.poly([(18,32),(46,32),(46,38),(50,38),(50,54),(46,54),(46,60),(20,60),(20,54),(16,54),(16,42),(10,42),(10,36),(18,36)],DARK)
    a.rect(20,34,24,22,'#7a6577'); a.rect(26,34,12,20,'#e2d6be')
    a.rect(30,34,4,6,'#bc595b'); a.rect(28,40,8,12,'#bc595b')
    a.rect(18,42,8,12,'#5a536d'); a.rect(40,40,8,14,'#5a536d')
    a.rect(6,38,18,8,DARK); a.rect(6,40,16,4,'#80b88e')
    a.rect(44,46,14,8,DARK); a.rect(46,48,12,4,'#80b88e')
    a.bubble(16,6,34,30,'#83b99a','#b1d2ac','#5f967e')
    a.rect(20,4,6,8,DARK); a.rect(28,2,6,8,DARK); a.rect(36,4,6,6,DARK)
    a.rect(20,16,10,8,WHITE); a.rect(36,14,10,10,WHITE)
    a.rect(22,18,4,4,DARK); a.rect(36,16,4,4,DARK)
    a.rect(24,28,18,4,DARK); a.rect(28,28,4,4,WHITE); a.rect(36,28,4,2,WHITE)
    return a


def sun():
    a=Art('Sunshine')
    for x,y,w,h in [(28,2,8,10),(28,52,8,10),(2,28,10,8),(52,28,10,8),(8,8,8,8),(48,8,8,8),(8,48,8,8),(48,48,8,8)]: a.rect(x,y,w,h,'#e9a53c')
    a.bubble(14,14,36,36,GOLD,'#fff0a3','#f1ad39')
    return a


def seed():
    a=Art('Little seed')
    a.bubble(20,30,26,28,'#a57a51','#d4aa70')
    a.rect(30,12,6,24,DEEP_GREEN)
    a.poly([(32,18),(22,18),(22,14),(10,14),(10,6),(22,6),(22,10),(28,10),(28,14),(32,14)],DEEP_GREEN)
    a.rect(14,8,10,4,LIGHT_GREEN)
    a.poly([(34,14),(40,14),(40,8),(46,8),(46,4),(56,4),(56,12),(52,12),(52,18),(44,18),(44,22),(34,22)],DEEP_GREEN)
    a.rect(42,12,10,4,GREEN)
    return a


def trophy():
    a=Art('Garden trophy')
    a.rect(8,12,48,20,DARK); a.rect(12,16,40,12,GOLD); a.rect(16,18,32,8,'#fff1bf')
    a.poly([(18,8),(46,8),(46,32),(42,32),(42,38),(36,38),(36,48),(48,48),(48,58),(16,58),(16,48),(28,48),(28,38),(22,38),(22,32),(18,32)],DARK)
    a.rect(22,12,20,20,GOLD); a.rect(26,32,12,4,'#e6a342'); a.rect(30,36,4,16,'#e6a342'); a.rect(20,52,24,4,GOLD)
    a.rect(24,14,4,14,'#ffe79b'); a.rect(30,20,4,8,'#fff1bf'); a.rect(28,22,8,4,'#fff1bf')
    return a


def leaf():
    a=Art('Leaf')
    a.poly([(10,42),(10,30),(14,30),(14,22),(20,22),(20,16),(28,16),(28,12),(54,12),(54,32),(50,32),(50,40),(44,40),(44,46),(36,46),(36,50),(18,50),(18,56),(12,56),(12,50),(8,50),(8,44)],DARK)
    a.poly([(14,40),(14,30),(18,30),(18,24),(24,24),(24,18),(32,18),(32,16),(50,16),(50,30),(46,30),(46,38),(40,38),(40,44),(30,44),(30,46),(18,46)],GREEN)
    for x,y in [(14,46),(20,40),(26,34),(32,28),(38,22)]: a.rect(x,y,8,4,LIGHT_GREEN)
    return a


def grass():
    a=Art('Pixel meadow tile')
    a.rect(0,0,64,64,'#80b34b')
    for x,y in [(6,8),(38,4),(22,30),(50,38),(6,52)]:
        a.rect(x,y,2,6,'#659640'); a.rect(x+4,y+2,2,4,'#659640'); a.rect(x+2,y+6,2,2,'#659640')
    for x,y in [(26,10),(52,20),(12,36),(36,50)]: a.rect(x,y,4,2,'#97c45a')
    return a


def flower():
    a=Art('Meadow flower')
    a.rect(30,30,4,26,DEEP_GREEN); a.rect(22,44,8,4,GREEN)
    for x,y in [(20,18),(34,18),(14,28),(38,28),(20,38),(32,38)]: a.oval(x,y,14,14,'#ffe9ab')
    a.bubble(24,26,16,16,GOLD)
    return a


def main():
    builders=[cat,dog,rabbit,fish,duck,cow,pig,sheep,horse,panda,apple,banana,pear,grape,peach,mango,lemon,strawberry,watermelon,pineapple]
    for build in builders: build().save(f'words/{build.__name__}.svg')
    colors={
        'red':('#e95d63','#bc3d50','#ffac9a'),
        'blue':('#4c8ddb','#3560b0','#91c6f2'),
        'yellow':('#f6d452','#d1a536','#fff3a2'),
        'green':('#74b84c','#44834b','#b0df75'),
        'pink':('#f3a0be','#ce6e9f','#ffd3dd'),
        'orange':('#ef944b','#cf6b38','#ffd083'),
        'purple':('#a879cb','#7d54aa','#d4b4ef'),
        'brown':('#9c6d4b','#704a37','#cc9b69'),
        'black':('#303b4c','#182432','#536174'),
        'white':('#fffdf1','#e2dcca','#ffffff'),
    }
    for name,palette in colors.items(): color_ball(name,*palette).save(f'words/{name}.svg')
    for build in [shooter,sunflower,wall,zombie,sun,seed,trophy,leaf,grass,flower]: build().save(f'{build.__name__}.svg')
    logo=sunflower(); logo.name='Word Garden emblem'; logo.save('logo.svg')
    print(f'Generated {len(list(ROOT.rglob("*.svg")))} original SVG assets in {ROOT}')


if __name__ == '__main__':
    main()
