from PIL import Image
from collections import deque

p = "frontend/public/images/razorpay-logo.png"
im = Image.open(p).convert("RGBA")
px = im.load()
w, h = im.size

bg = px[0, 0][:3]
visited = set()
q = deque()

def is_background(x, y):
    r, g, b = px[x, y][:3]
    return max(abs(r-bg[0]), abs(g-bg[1]), abs(b-bg[2])) <= 35

for x in range(w):
    q.append((x, 0))
    q.append((x, h-1))
for y in range(h):
    q.append((0, y))
    q.append((w-1, y))

while q:
    x, y = q.popleft()
    if (x, y) in visited or not is_background(x, y):
        continue
    visited.add((x, y))
    px[x, y] = (255, 255, 255, 0)
    for nx, ny in ((x+1,y), (x-1,y), (x,y+1), (x,y-1)):
        if 0 <= nx < w and 0 <= ny < h and (nx, ny) not in visited:
            q.append((nx, ny))

im.save(p)
print("Outer background removed. Logo details preserved.")
