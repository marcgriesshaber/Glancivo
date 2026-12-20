"""Original metric artwork, drawn offline on a shared 36 px / 2 px stroke grid."""
from PIL import Image, ImageDraw


def symbols():
    result = {}
    scale = 4
    for name in ('bot', 'chat', 'checklist', 'tools', 'bell', 'chart', 'calendar', 'clock', 'wallet'):
        image = Image.new('L', (144, 144))
        d = ImageDraw.Draw(image)
        def line(points, width=2):
            d.line([(int(x*scale), int(y*scale)) for x,y in points], fill=255, width=width*scale, joint='curve')
        def box(bounds, radius=3):
            d.rounded_rectangle(tuple(int(v*scale) for v in bounds), radius=radius*scale, outline=255, width=2*scale)
        def ellipse(bounds, fill=None):
            d.ellipse(tuple(int(v*scale) for v in bounds), fill=fill, outline=255, width=2*scale)
        if name == 'bot':
            box((6,10,30,29),5)
            line([(18,10),(18,5)])
            ellipse((16,3,20,7),255)
            ellipse((11,16,14,19),255); ellipse((22,16,25,19),255)
            line([(13,24),(23,24)])
            line([(3,16),(3,23)]); line([(33,16),(33,23)])
        elif name == 'chat':
            box((4,5,32,26),5)
            line([(9,26),(9,32),(17,26)])
            for x in (11,18,25): ellipse((x-1,14,x+1,16),255)
        elif name == 'checklist':
            box((6,4,30,32))
            for y in (11,19,27):
                line([(10,y),(12,y+2),(16,y-3)])
                line([(20,y),(26,y)])
        elif name == 'tools':
            # Open-ended wrench and a separate screwdriver.
            line([(7,4),(7,10),(12,13),(17,10),(17,4)])
            line([(7,4),(4,8),(4,13),(9,17),(9,29)])
            line([(17,4),(20,8),(20,13),(15,17),(15,29)])
            d.arc((9*scale,26*scale,15*scale,32*scale),0,180,fill=255,width=2*scale)
            box((24,19,31,32),2)
            line([(27.5,19),(27.5,5)]); line([(25,5),(30,5)])
        elif name == 'bell':
            line([(5,26),(8,22),(8,15),(10,9),(15,6),(21,6),(26,9),(28,15),(28,22),(31,26),(5,26)])
            line([(18,3),(18,6)])
            d.arc((14*scale,26*scale,22*scale,33*scale),0,180,fill=255,width=2*scale)
        elif name == 'chart':
            line([(5,5),(5,30),(32,30)])
            line([(9,24),(15,17),(21,21),(30,9)])
            for x,y in ((9,24),(15,17),(21,21),(30,9)): ellipse((x-1.5,y-1.5,x+1.5,y+1.5),255)
        elif name == 'calendar':
            box((5,7,31,32))
            line([(5,14),(31,14)])
            line([(12,3),(12,10)]); line([(24,3),(24,10)])
            for x,y in ((12,20),(23,20),(12,27),(23,27)): box((x-1,y-1,x+1,y+1),0)
        elif name == 'clock':
            ellipse((4,4,32,32))
            line([(18,10),(18,18),(24,22)])
            for p in ([(18,5),(18,7)],[(18,29),(18,31)],[(5,18),(7,18)],[(29,18),(31,18)]): line(p)
        else:
            box((4,9,31,30))
            line([(6,9),(25,4),(28,9)])
            box((23,16,33,24),2)
            ellipse((26,19,28,21),255)
        result[name] = image.resize((36,36), Image.Resampling.LANCZOS)
    return result
