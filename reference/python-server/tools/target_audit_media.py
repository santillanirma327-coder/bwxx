"""Encode browser screenshot sequences and select verifiable evidence frames."""
import json
import os
import subprocess
import shutil
import sys

OUT = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'tests', 'output', 'CRITICAL-1')
sys.path.insert(0, os.path.join(OUT, 'media-deps'))
import imageio_ffmpeg
from PIL import Image, ImageDraw


def render(label):
    with open(os.path.join(OUT, label + '-frames.json'), encoding='utf-8') as f:
        entries = json.load(f)
    selected = entries[::max(1, len(entries) // 24)][:24]
    sheet = Image.new('RGB', (6 * 235, 4 * 240), 'white')
    draw = ImageDraw.Draw(sheet)
    for index, entry in enumerate(selected):
        image = Image.open(os.path.join(OUT, entry['file']))
        image.thumbnail((235, 215))
        x, y = (index % 6) * 235, (index // 6) * 240
        sheet.paste(image, (x, y))
        draw.text((x + 3, y + 217), f"{entry['file']} {entry['ms']}ms", fill='black')
    sheet.save(os.path.join(OUT, label + '-contact.jpg'))
    concat = os.path.join(OUT, label + '-concat.txt')
    with open(concat, 'w', encoding='utf-8') as f:
        for index, entry in enumerate(entries):
            duration = ((entries[index + 1]['ms'] - entry['ms']) / 1000
                        if index + 1 < len(entries) else 0.05)
            f.write("file '" + entry['file'] + "'\n")
            f.write(f"duration {max(0.02, min(duration, 2)):.4f}\n")
    result = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-y', '-loglevel', 'error',
                             '-f', 'concat', '-safe', '0', '-i', concat,
                             '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2',
                             '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '25',
                             '-movflags', '+faststart', os.path.join(OUT, label + '.mp4')],
                            capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr)
    print(label, len(entries), entries[-1]['ms'], 'ms')


def publish():
    final = os.path.join(OUT, 'final')
    os.makedirs(final, exist_ok=True)
    frames = {
        '01-zhuge-simultaneous.jpg': 'simultaneous-rear-replay-frame-0075.jpg',
        '02-zhuge-three-targets.jpg': 'simultaneous-rear-replay-frame-0105.jpg',
        '03-guan-single.jpg': 'simultaneous-rear-replay-frame-0150.jpg',
        '04-zhang-front.jpg': 'simultaneous-rear-replay-frame-0210.jpg',
        '05-zhao-column.jpg': 'simultaneous-rear-replay-frame-0270.jpg',
        '06-sima-all.jpg': 'simultaneous-ranges-frame-0076.jpg',
        '07-sima-all-hit.jpg': 'simultaneous-ranges-frame-0095.jpg',
        '08-healing.jpg': 'simultaneous-healers-frame-0020.jpg',
        '09-priority.jpg': 'simultaneous-priority-frame-0080.jpg',
        '10-deng-female.jpg': 'final-special-frame-0040.jpg',
        '11-sun-male.jpg': 'final-special-frame-0080.jpg',
        '12-zhang-two-columns.jpg': 'final-special-frame-0180.jpg',
        '13-demon-highest-random.jpg': 'final-special-frame-0260.jpg',
    }
    for name, source in frames.items():
        shutil.copy2(os.path.join(OUT, source), os.path.join(final, name))
    videos = ['simultaneous-rear-replay', 'simultaneous-ranges', 'simultaneous-healers',
              'simultaneous-priority', 'final-special', 'simultaneous-extra']
    for name in videos:
        shutil.copy2(os.path.join(OUT, name + '.mp4'), os.path.join(final, name + '.mp4'))
    with open(os.path.join(final, 'screenshots.json'), 'w', encoding='utf-8') as f:
        json.dump(frames, f, indent=2)
    print('Published', len(frames), 'screenshots and', len(videos), 'videos')


if __name__ == '__main__':
    for label in sys.argv[1:]:
        publish() if label == '--publish' else render(label)
