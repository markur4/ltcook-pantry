# The server of Crawl4AI 0.9.6 with what reading a page needs. The official image has 3.99 GB: three
# browsers, Chromium twice, compilers, and libraries for grouping texts and for asking a model.
# This one has about 890 MB. Crawl4AI's code is the same, except that it waits for a page to settle.
# One stage only: podman would keep another one as an unnamed image of 538 MB.
# !! Only /md without a model is supported. Raise the number in crawl4ai.ts with every change here.
FROM docker.io/library/python@sha256:1475c4f5b6bcb7d35e57661d6f5d7429ec4041275633c15f2b49350ac898276d
ENV PYTHONUNBUFFERED=1 PYTHON_ENV=production REDIS_HOST=localhost REDIS_PORT=6379 PLAYWRIGHT_BROWSERS_PATH=/browsers
RUN python - <<'EOF'
import hashlib, io, shutil, tarfile, urllib.request
from pathlib import Path
url = 'https://github.com/unclecode/crawl4ai/archive/refs/tags/v0.9.6.tar.gz'
source = urllib.request.urlopen(url).read()
assert hashlib.sha256(source).hexdigest() == '76d2a5b1b20d0ea35b34c263edefa7da5363e3dbe53128a1619771082ac22ee6', 'The source of Crawl4AI 0.9.6 changed.'
tarfile.open(fileobj=io.BytesIO(source)).extractall('/source', filter='data')
shutil.move('/source/crawl4ai-0.9.6/deploy/docker', '/app')
shutil.rmtree('/source')
for unused in [*Path('/app').glob('*test*.py'), *Path('/app').glob('*.md')]:
    unused.unlink()
EOF
# Crawl4AI takes the text once a page has loaded, when many scripts have not filled it yet: a
# profile on Bluesky came back with 3 of its 1,500 words. Now it waits until the text has not grown
# for one second, or for four when there is hardly any, and for ten at most.
RUN python - <<'EOF'
from pathlib import Path
settled = '''js:(() => {
  let length = -1, since = 0;
  return () => {
    const now = performance.now(), seen = document.body ? document.body.innerText.length : 0;
    if (seen !== length) [length, since] = [seen, now];
    return now - since > (length > 500 ? 1000 : 4000);
  };
})()'''
api = Path('/app/api.py')
start, markdown = api.read_text().split('async def handle_markdown_request', 1)
before = 'cache_mode=cache_mode\n'
assert before in markdown, 'The code of Crawl4AI changed.'
markdown = markdown.replace(before, f'cache_mode=cache_mode, wait_for={settled!r}, wait_for_timeout=10000\n', 1)
api.write_text(start + 'async def handle_markdown_request' + markdown)
EOF
# What pip chose for Crawl4AI 0.9.6 on 2026-12-16. Left out: scipy, shapely, nltk, litellm, openai, tokenizers and what
# only they need. supervisor comes from Debian there, which brings a second Python.
COPY <<'EOF' /requirements.txt
aiofiles==25.1.0
aiohappyeyeballs==2.7.1
aiohttp==3.14.5
aiosignal==1.4.0
aiosqlite==0.22.1
annotated-doc==0.0.7
annotated-types==0.8.0
anyio==4.9.0
attrs==26.1.0
beautifulsoup4==4.15.0
brotli==1.2.1
certifi==2026.11.20
cffi==2.1.1
chardet==7.7.0
charset-normalizer==3.5.3
click==8.5.1
cryptography==51.0.1
cssselect==1.6.0
Deprecated==3.0.1
distro==1.9.0
dnspython==2.9.2
email_validator==2.2.0
fake-useragent==2.2.0
fastapi==0.136.3
frozenlist==1.8.0
greenlet==3.5.6
gunicorn==27.0.1
h11==0.16.0
h2==4.4.1
hpack==4.2.0
httpcore==1.0.9
httpx==0.29.0
httpx-sse==0.4.3
humanize==4.17.0
hyperframe==6.1.0
idna==3.22
Jinja2==3.1.6
jsonschema==4.26.0
jsonschema-specifications==2025.9.1
lark==1.3.1
limits==5.8.0
lxml==6.2.1
markdown-it-py==4.3.0
MarkupSafe==3.0.4
mcp==1.30.0
mdurl==0.1.2
multidict==7.3.0
numpy==2.5.5
packaging==26.4
patchright==1.64.4
pillow==13.0.0
playwright==1.66.0
playwright-stealth==2.0.3
prometheus-fastapi-instrumentator==8.1.1
prometheus_client==0.27.0
propcache==0.5.4
psutil==7.2.2
pycparser==3.12
pydantic==2.14.4
pydantic-settings==2.16.4
pydantic_core==2.50.5
pyee==14.0.0
Pygments==2.21.0
PyJWT==2.10.1
pyOpenSSL==26.5.1
python-dotenv==1.2.4
python-multipart==0.0.34
PyYAML==6.0.5
rank-bm25==0.2.2
redis==8.2.1
referencing==0.37.0
regex==2026.12.10
requests==2.34.2
rich==15.0.0
rpds-py==2026.9.1
slowapi==0.1.9
sniffio==1.3.1
snowballstemmer==2.2.0
soupsieve==4.1.5
sse-starlette==2.2.1
starlette==1.10.0
tiktoken==0.14.0
typing-inspection==0.4.5
typing_extensions==4.16.0
urllib3==2.8.1
uvicorn==0.57.0
websockets==17.4
wrapt==2.5.2
xxhash==3.8.2
yarl==1.25.1
crawl4ai==0.9.6
supervisor==4.3.0
EOF
# patchright brings a second Node.js. Only Crawl4AI's hidden browser would start it.
RUN pip install --no-cache-dir --no-deps -r /requirements.txt \
 && rm -rf /usr/local/lib/python3.12/site-packages/patchright/driver
RUN apt-get update \
 && apt-get install -y --no-install-recommends redis-server fonts-liberation libasound2 libatk-bridge2.0-0 \
    libatk1.0-0 libatspi2.0-0 libcairo2 libcups2 libdbus-1-3 libdrm2 libgbm1 libglib2.0-0 libnspr4 libnss3 \
    libpango-1.0-0 libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2 \
 && rm -rf /var/lib/apt/lists/* \
 && playwright install --only-shell chromium \
 && rm -rf /browsers/ffmpeg-* \
 && useradd --create-home --uid 1000 appuser \
 && mkdir -p /var/lib/crawl4ai && chown appuser /var/lib/crawl4ai /var/lib/redis
# Crawl4AI asks for the full Chromium. The smaller one without windows answers in its place.
RUN python - <<'EOF'
import pathlib
from playwright.sync_api import sync_playwright
names = ('chrome-headless-shell', 'headless_shell')
shell = next(p for p in pathlib.Path('/browsers').rglob('*') if p.name in names and p.is_file())
with sync_playwright() as playwright:
    chrome = pathlib.Path(playwright.chromium.executable_path)
if chrome != shell:
    chrome.parent.mkdir(parents=True, exist_ok=True)
    chrome.write_text(f'#!/bin/sh\nexec {shell} "$@"\n')
    chrome.chmod(0o755)
    (chrome.parent.parent / 'INSTALLATION_COMPLETE').touch()
EOF
COPY <<'EOF' /app/config.yml
app:
  title: "Pantry Crawl4AI"
  host: "0.0.0.0"
  port: 11235
  workers: 1
  timeout_keep_alive: 300
limits:
  max_pages: 2
  max_depth: 2
security:
  enabled: true
  jwt_enabled: false
  trusted_hosts: ["localhost", "127.0.0.1", "crawl4ai"]
crawler:
  pool:
    max_pages: 2
    idle_ttl_sec: 300
    max_pages_before_recycle: 200
observability:
  prometheus:
    enabled: false
EOF
WORKDIR /app
USER appuser
EXPOSE 11235
CMD ["bash", "entrypoint.sh"]
