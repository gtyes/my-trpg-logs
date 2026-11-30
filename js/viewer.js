// 全局变量
        let vnBgmEvents = [];
        let vnBackgroundEvents = [];
        let vnForegroundEvents = [];
        let vnFgLayers = new Map();
        let vnBgmAudio = new Audio();
        let vnBgmRetryHandler = null;
        let vnMuted = false;
        let vnCurrentBgmUrl = '';
        let vnSfxEvents = [];
        let vnSfxAudios = [];   // 当前步骤正在播放的音效
        let vnSfxRetryHandlers = new Map();
        let vnBrowserSpeechUtterance = null;
        let vnBrowserSpeechStepIndex = -1;
        let chapterImageMap = {}; // 章节名 -> 右侧图片URL
        let extendFormats = {};
        let extendSettings = { ruleSystem: 'coc_houserule' };
        let logData = null;
        let filteredLogs = [];
        let vnSteps = [];
        let vnIndex = 0;
        let vnAuto = false;
        let vnHideChat = false;   // 对话模式：屏蔽所有闲聊频道
        let vnTheme = 'default';  // 对话主题（每个 log 各自记住）
        let vnTyping = false;
        let vnTypeTimer = null;
        let vnAutoTimer = null;
        let vnPageTimer = null;
        let vnSpeechAutoplayFailed = false;
        let vnLogSearchKeyword = '';
        let vnLogSearchTimer = null;
        let vnLogSearchResults = [];
        let vnLogMenuStart = 0;
        let vnLogMenuEnd = 0;
        let vnCurrentText = '';
        let vnTextIndex = 0;
        let vnPortraitMap = {};
        let viewMode = 'scroll';          // 'scroll' 连续 | 'paged' 分页
        let scrollLoadedCount = 0;        // 连续模式已经渲染了多少条
        let scrollObserver = null;
        let currentContinuousChapter = 0; 
        let currentPage = 1;
        const pageSize = 50;
        let currentFilters = {
            characters: [],
            channels: [],
            searchText: ''
        };
        let vnPageStart = 0;      // 当前这一页从整段文本的哪个位置开始
        let vnHasMoreText = false; // 当前消息是否还有下一页
        let chapters = [];
        let currentRenderedChapter = null; 
        let collapseChatChannels = false;
        let hideChatChannels = false;
        const collapsedChannelGroups = new Set();
        const expandedChannelGroups = new Set();
        const chatChannelKeywords = ['闲聊', '聊天', '杂谈', '闲谈', '扯淡', '水群'];
        let currentRightImageUrl = ''; // 记录当前右侧图片URL
        let isImageCollapsed = false; // 记录图片是否收起
        

        function showVnRotateHint() {
            const hint = document.getElementById('vnRotateHint');
            if (hint) hint.classList.add('show');
        }

        let vnOrientationBlocked = false;

        function handleVnOrientationChange() {
            const vnOpen = document.getElementById('vnOverlay').classList.contains('show');
            const hint = document.getElementById('vnRotateHint');

            if (!vnOpen) {
                if (hint) hint.classList.remove('show');
                vnOrientationBlocked = false;
                return;
            }
            if (isVnOpeningVisible()) {
                // OP 正在播放，不要提前渲染正片 / 启动 BGM
                return;
            }

            const blocked = !isVnLandscape();

            if (blocked && !vnOrientationBlocked) {
                vnOrientationBlocked = true;
                if (hint) hint.classList.add('show');
                clearVnTimers();            // 暂停打字/自动播放
                stopVnBgm();
                stopVnSfx();
            } else if (!blocked && vnOrientationBlocked) {
                vnOrientationBlocked = false;
                if (hint) hint.classList.remove('show');
                renderVnStep();             // 回到横屏后继续当前句
            }
        }

        window.addEventListener('resize', handleVnOrientationChange);
        window.addEventListener('orientationchange', handleVnOrientationChange);

        function onVnLogSearchInput(value) {
            if (vnLogSearchTimer) clearTimeout(vnLogSearchTimer);

            vnLogSearchTimer = setTimeout(() => {
                vnLogSearchKeyword = (value || '').trim().toLowerCase();

                const menu = document.getElementById('vnLogMenu');
                if (menu && menu.classList.contains('show')) {
                    renderVnLogMenu(true);
                }
            }, 200);
        }

        function renderVnLogSearchResults() {
            const menu = document.getElementById('vnLogMenu');
            if (!menu) return;

            const kw = vnLogSearchKeyword;
            const results = [];

            vnSteps.forEach((step, index) => {
                if (step.type === 'chapter') {
                    if ((step.chapterName || '').toLowerCase().includes(kw)) {
                        results.push(index);
                    }
                    return;
                }

                const msg = step.msg;
                const haystack = [
                    msg.text || '',
                    msg.name || '',
                    typeof msg.dice === 'string' ? msg.dice : '',
                    msg.extend ? JSON.stringify(msg.extend) : ''
                ].join('\n').toLowerCase();

                if (haystack.includes(kw)) {
                    results.push(index);
                }
            });

            vnLogSearchResults = results.slice(0, 300);   // 最多显示 300 条
            menu.innerHTML = '';

            if (!results.length) {
                const empty = document.createElement('div');
                empty.className = 'vn-log-empty';
                empty.textContent = '没有匹配的对话';
                menu.appendChild(empty);
                return;
            }

            appendVnLogItemsByIndexes(vnLogSearchResults);
        }

        function appendVnLogItemsByIndexes(indexes) {
            const menu = document.getElementById('vnLogMenu');
            if (!menu) return;

            const frag = document.createDocumentFragment();

            indexes.forEach(i => {
                const step = vnSteps[i];
                if (step) frag.appendChild(createVnLogItem(step, i));
            });

            menu.appendChild(frag);
        }

        function normalizeVnMediaEvents(list, idToIndex) {
            return (list || [])
                .map(event => {
                    let position = parseInt(
                        event.position !== undefined ? event.position : event.messageIndex,
                        10
                    ) || 0;

                    // 有 messageId 就以它为准
                    if (event.messageId && idToIndex.has(String(event.messageId))) {
                        position = idToIndex.get(String(event.messageId)) + 1;
                    }

                    return {
                        position,
                        url: String(event.url || '')
                    };
                })
                .filter(event => event.position > 0)
                .sort((a, b) => a.position - b.position);
        }
        function normalizeVnForegroundEvents(list) {
            return (list || [])
                .map((event, index) => {
                    let start = parseInt(
                        event.startMessageIndex !== undefined && event.startMessageIndex !== null
                            ? event.startMessageIndex
                            : event.startPosition,
                        10
                    ) || 0;

                    let end = parseInt(
                        event.endMessageIndex !== undefined && event.endMessageIndex !== null
                            ? event.endMessageIndex
                            : event.endPosition,
                        10
                    ) || 0;

                    if (!start || !end) return null;
                    if (end < start) {
                        const t = start;
                        start = end;
                        end = t;
                    }

                    return {
                        key: String(event.id || `fg-${index}`),
                        start,
                        end,
                        url: String(event.url || '').trim()
                    };
                })
                .filter(event => event && event.url);

            // ★ 注意：不要 sort，数组顺序就是添加顺序
        }

        function initVnMediaEvents() {
            const idToIndex = new Map();
            (logData.logs || []).forEach((msg, index) => {
                if (msg && msg.id !== undefined) {
                    idToIndex.set(String(msg.id), index);
                }
            });

            vnBgmEvents = normalizeVnMediaEvents(logData.bgmEvents, idToIndex);
            vnBackgroundEvents = normalizeVnMediaEvents(logData.backgroundEvents, idToIndex);
            vnSfxEvents = normalizeVnMediaEvents(logData.sfxEvents, idToIndex);
            vnForegroundEvents = normalizeVnForegroundEvents(logData.foregroundEvents);

            console.log(
                `[VN] 媒体事件：BGM ${vnBgmEvents.length} / 背景 ${vnBackgroundEvents.length} / 前景 ${vnForegroundEvents.length} / 音效 ${vnSfxEvents.length}`
            );

        }


        function getLatestBgmEvent(position) {
            let result = null;

            for (const event of vnBgmEvents) {
                if (event.position > position) break;
                result = event;
            }

            return result;
        }

        // 只写了文件名时默认去 audio/ 找；空格转义
        function resolveMediaUrl(rawUrl) {
            let url = String(rawUrl || '').trim();
            if (!url || url === '__stop__') return url;

            if (!/^(https?:|data:|blob:)/i.test(url) &&
                !url.startsWith('/') &&
                !url.includes('/')) {
                url = 'audio/' + url;
            }

            return url.replace(/ /g, '%20');
        }

        function clearVnBgmRetry() {
            if (!vnBgmRetryHandler) return;
            document.removeEventListener('click', vnBgmRetryHandler, true);
            document.removeEventListener('keydown', vnBgmRetryHandler, true);
            vnBgmRetryHandler = null;
        }

        function playVnBgm(url) {
            const src = resolveMediaUrl(url);
            if (!src) return;

            const isNewSource = vnCurrentBgmUrl !== src;
            if (isNewSource) {
                clearVnBgmRetry();
                vnBgmAudio.pause();
                vnBgmAudio.src = src;
                vnBgmAudio.loop = true;
                vnBgmAudio.volume = 0.6;
                vnBgmAudio.muted = vnMuted;
                vnBgmAudio.preload = 'auto';

                // 只在真正换曲时打一条
                console.log('[VN] BGM 切换 →', src);

                vnBgmAudio.addEventListener('error', () => {
                    const mediaError = vnBgmAudio.error;
                    console.error('[VN] BGM 加载失败:', {
                        src,
                        mediaError,
                        mediaErrorCode: mediaError && mediaError.code,
                        mediaErrorMessage: mediaError && mediaError.message,
                        networkState: vnBgmAudio.networkState,
                        readyState: vnBgmAudio.readyState
                    });
                }, { once: true });
                vnCurrentBgmUrl = src;
            } else if (!vnBgmAudio.paused) {
                return;
            }

            clearVnBgmRetry();
            const playPromise = vnBgmAudio.play();

            if (playPromise && typeof playPromise.catch === 'function') {
                playPromise.catch(err => {
                    console.warn('[VN] BGM 播放失败，等待用户操作后重试:', err);

                    const retry = () => {
                        clearVnBgmRetry();
                        const retryPromise = vnBgmAudio.play();
                        if (retryPromise && typeof retryPromise.then === 'function') {
                            retryPromise
                                .then(() => console.log('[VN] BGM 重试播放成功'))
                                .catch(e => console.warn('[VN] BGM 重试仍失败:', e));
                        }
                    };
                    clearVnBgmRetry();
                    vnBgmRetryHandler = retry;
                    document.addEventListener('click', retry, { once: true, capture: true });
                    document.addEventListener('keydown', retry, { once: true, capture: true });
                });
            }

        }

        function stopVnBgm() {
            clearVnBgmRetry();
            vnBgmAudio.pause();
            try {
                vnBgmAudio.currentTime = 0;
            } catch (e) { /* 未加载时忽略 */ }
            vnCurrentBgmUrl = '';
        }

        function applyBgmForPosition(position) {
            if (isVnOpeningVisible()) return; 
            const event = getLatestBgmEvent(Number(position) || 0);
            if (!event) return;

            const url = (event.url || '').trim();

            if (!url || url === '__stop__') {
                stopVnBgm();
                return;
            }

            // 这里不再打日志，playVnBgm 内部只在换曲时输出一条
            playVnBgm(url);
        }


        function isChatChannelName(channel) {
            const name = channel || '默认频道';
            return chatChannelKeywords.some(keyword => name.includes(keyword));
        }
        let vnBgCurrentUrl = '';
        let vnBgPendingUrl = null;
        let vnBgRequestId = 0;
        const vnPreloadedImages = new Map();

        function preloadVnImage(url) {
            const imageUrl = String(url || '').trim();
            if (!imageUrl || imageUrl === '__stop__') return Promise.resolve(true);

            const existing = vnPreloadedImages.get(imageUrl);
            if (existing) return existing;

            let resolveLoad;
            const promise = new Promise(resolve => {
                resolveLoad = resolve;
            });
            const image = new Image();
            vnPreloadedImages.set(imageUrl, promise);

            image.onload = () => {
                image.onload = null;
                image.onerror = null;
                resolveLoad(true);
            };
            image.onerror = () => {
                image.onload = null;
                image.onerror = null;
                if (vnPreloadedImages.get(imageUrl) === promise) {
                    vnPreloadedImages.delete(imageUrl);
                }
                resolveLoad(false);
            };
            image.src = imageUrl;

            if (vnPreloadedImages.size > 24) {
                const oldestUrl = vnPreloadedImages.keys().next().value;
                if (oldestUrl !== imageUrl) vnPreloadedImages.delete(oldestUrl);
            }
            return promise;
        }

        function preloadVnStepImages(step) {
            if (!step) return;

            const urls = [getVnBackgroundUrlForStep(step), step.portraitUrl];
            const position = Number(step.position) || 0;
            vnForegroundEvents.forEach(event => {
                if (position >= event.start && position <= event.end) {
                    urls.push(event.url);
                }
            });

            const message = step.msg;
            if (message) {
                urls.push(message.messageImage);
                if (message.dice || message.extend) {
                    urls.push(getExtendImage(getExtendResultType(message)));
                }
            }

            urls.forEach(preloadVnImage);
        }

        function preloadUpcomingVnImages() {
            const end = Math.min(vnSteps.length, vnIndex + 2);
            for (let index = vnIndex; index < end; index++) {
                preloadVnStepImages(vnSteps[index]);
            }
        }

        function setVnBackground(url) {
            const base = document.getElementById('vnBg');
            const next = document.getElementById('vnBgNext');
            if (!base || !next) return;

            const target = url || '';
            if (target === vnBgCurrentUrl) {
                if (vnBgPendingUrl) {
                    vnBgRequestId++;
                    vnBgPendingUrl = null;
                    next.style.transition = 'none';
                    next.style.opacity = '0';
                    next.style.backgroundImage = 'none';
                }
                return;
            }
            if (target === vnBgPendingUrl) return;

            const cssUrl = target ? `url('${target}')` : 'none';
            const requestId = ++vnBgRequestId;
            vnBgPendingUrl = target;
            const applyBackground = () => {
                if (requestId !== vnBgRequestId) return;

                // 首次设置：直接显示，不做过渡
                if (!vnBgCurrentUrl) {
                    base.style.backgroundImage = cssUrl;
                    vnBgCurrentUrl = target;
                    vnBgPendingUrl = null;
                    return;
                }

                // 交叉淡入：先把新图放到上层，再淡入
                next.style.transition = 'none';
                next.style.backgroundImage = cssUrl;
                next.style.opacity = '0';

                void next.offsetWidth; // 强制回流，让过渡生效

                next.style.transition = 'opacity 0.8s ease';
                next.style.opacity = '1';

                let finished = false;

                const finish = () => {
                    if (finished || requestId !== vnBgRequestId) return;
                    finished = true;

                    // 把新图落到底层，再把上层清空
                    base.style.backgroundImage = cssUrl;
                    next.style.transition = 'none';
                    next.style.opacity = '0';
                    next.style.backgroundImage = 'none';

                    vnBgCurrentUrl = target;
                    vnBgPendingUrl = null;
                };

                next.addEventListener('transitionend', finish, { once: true });
                setTimeout(finish, 900); // 兜底
            };

            if (!target) {
                applyBackground();
                return;
            }

            preloadVnImage(target).then(loaded => {
                if (!loaded) console.warn('[VN] 背景图片加载失败:', target);
                applyBackground();
            });
        }

        function getVnBackgroundUrlForStep(step) {
            const stepPosition = Number(step.position) || 0;

            // 找当前位置之前（含）的最后一条背景事件，不再限制在章节内
            let eventUrl = '';

            if (stepPosition > 0) {
                for (const event of vnBackgroundEvents) {
                    if (event.position > stepPosition) break;
                    eventUrl = event.url;
                }
            }

            // __stop__ 视为“取消事件”，回到章节背景
            if (eventUrl === '__stop__') {
                eventUrl = '';
            }

            // 有设置就用设置，没有设置才用章节背景
            let backgroundUrl = eventUrl;

            if (!backgroundUrl) {
                const chapterInfo = chapterImageMap[step.chapterName];
                backgroundUrl = chapterInfo ? chapterInfo.background : '';
            }

            const finalUrl = backgroundUrl || '';
            return finalUrl;
        }

        function applyVnBackgroundForStep(step) {
            const bg = document.getElementById('vnBg');
            if (!bg) return;

            const finalUrl = getVnBackgroundUrlForStep(step);
            const stepPosition = Number(step.position) || 0;
            if (finalUrl !== vnBgCurrentUrl) {
                if (finalUrl) {
                    console.log('[VN] 背景切换 @', stepPosition, '→', finalUrl);
                }
            }
            setVnBackground(finalUrl);

        }
        function clearVnForegroundLayers() {
            const container = document.getElementById('vnFgLayer');
            if (container) container.innerHTML = '';
            vnFgLayers.clear();
        }

        function applyVnForegroundForStep(step) {
            const container = document.getElementById('vnFgLayer');
            if (!container) return;

            const pos = Number(step.position) || 0;

            // 当前消息位置命中的所有前景
            const active = pos > 0
                ? vnForegroundEvents.filter(event =>
                    pos >= event.start && pos <= event.end
                )
                : [];

            const activeKeys = new Set(active.map(event => event.key));

            // 删除当前不再生效的层
            vnFgLayers.forEach((layer, key) => {
                if (!activeKeys.has(key)) {
                    layer.remove();
                    vnFgLayers.delete(key);
                }
            });

            // 按数组顺序依次 append
            // appendChild 会把已存在的节点移到末尾，
            // 所以先添加的在下面，后添加的在上面
            active.forEach(event => {
                let layer = vnFgLayers.get(event.key);

                if (!layer) {
                    layer = document.createElement('div');
                    layer.className = 'vn-fg';
                    layer.dataset.fgKey = event.key;
                    vnFgLayers.set(event.key, layer);
                }

                const bg = `url("${event.url.replace(/"/g, '\\"')}")`;

                if (layer.style.backgroundImage !== bg) {
                    layer.style.backgroundImage = bg;
                }

                container.appendChild(layer);
            });
        }

        function clearVnSfxRetry(audio) {
            const retry = vnSfxRetryHandlers.get(audio);
            if (!retry) return;
            document.removeEventListener('click', retry, true);
            document.removeEventListener('keydown', retry, true);
            vnSfxRetryHandlers.delete(audio);
        }

        function clearVnSfxRetries() {
            Array.from(vnSfxRetryHandlers.keys()).forEach(audio => {
                clearVnSfxRetry(audio);
                audio.pause();
                vnSfxAudios = vnSfxAudios.filter(item => item !== audio);
            });
        }

        function stopVnSfx() {
            clearVnSfxRetries();
            vnSfxAudios.forEach(audio => {
                try {
                    audio.pause();
                    audio.currentTime = 0;
                } catch (e) { /* 忽略 */ }
            });
            vnSfxAudios = [];
        }

        function isVnDiceRoll(message) {
            if (!message) return false;

            const hasDiceResult = (typeof message.dice === 'string' && message.dice.trim())
                || Boolean(message.extend);
            if (hasDiceResult) {
                return true;
            }

            return /\bccb?\s*[<≤]\s*\d+/i.test(message.text || '');
        }

        function playVnSfxAudio(rawUrl, stepIndex, onEnded) {
            const src = resolveMediaUrl(rawUrl);
            if (!src || src === '__stop__') return;

            const audio = new Audio(src);
            audio.loop = false;
            audio.volume = 0.8;
            audio.preload = 'auto';
            audio.muted = vnMuted;
            audio._vnPlaybackStarted = false;

            let finished = false;
            const finish = () => {
                if (finished) return;
                finished = true;
                clearVnSfxRetry(audio);
                vnSfxAudios = vnSfxAudios.filter(item => item !== audio);
                if (vnIndex !== stepIndex) return;
                if (typeof onEnded === 'function') onEnded();
                scheduleVnAuto(800);
            };

            audio.addEventListener('play', () => {
                audio._vnPlaybackStarted = true;
                if (vnIndex === stepIndex) scheduleVnAuto();
            });
            audio.addEventListener('ended', finish, { once: true });
            audio.addEventListener('error', () => {
                console.error('[VN] 音效加载失败:', {
                    src,
                    mediaError: audio.error,
                    mediaErrorCode: audio.error && audio.error.code,
                    mediaErrorMessage: audio.error && audio.error.message,
                    networkState: audio.networkState,
                    readyState: audio.readyState
                });
                finish();
            }, { once: true });

            const playPromise = audio.play();
            if (playPromise && typeof playPromise.catch === 'function') {
                playPromise.catch(error => {
                    console.warn('[VN] 音效播放失败:', src, error);
                    if (!error || error.name !== 'NotAllowedError') return;

                    const retry = () => {
                        clearVnSfxRetry(audio);
                        if (vnIndex !== stepIndex || !vnSfxAudios.includes(audio)) return;

                        const retryPromise = audio.play();
                        if (retryPromise && typeof retryPromise.catch === 'function') {
                            retryPromise.catch(retryError => {
                                console.warn('[VN] 音效重试仍失败:', src, retryError);
                            });
                        }
                    };
                    clearVnSfxRetry(audio);
                    vnSfxRetryHandlers.set(audio, retry);
                    document.addEventListener('click', retry, { once: true, capture: true });
                    document.addEventListener('keydown', retry, { once: true, capture: true });
                });
            }

            vnSfxAudios.push(audio);
            console.log('[VN] 音效:', src);
        }

        function applySfxForPosition(position, step) {
            if (isVnOpeningVisible()) return;
            clearVnSfxRetries();
            const pos = Number(position) || 0;
            if (!pos) return;

            const events = vnSfxEvents.filter(event => event.position === pos);
            const message = step && step.type !== 'chapter' ? step.msg : null;
            const isDiceRoll = isVnDiceRoll(message);
            const resultType = isDiceRoll ? getExtendResultType(message) : 'normal';
            const resultSound = resultType === 'criticalSuccess'
                ? 'audio/成功.MP3'
                : resultType === 'criticalFailure'
                    ? 'audio/失败.MP3'
                    : '';

            // 这一条没有音效或骰点：不打断上一条正在播放的音效
            if (!events.length && !isDiceRoll) return;

            // 新步骤有音效时，先停掉旧的，再播放新音效
            stopVnSfx();

            events.forEach(event => {
                playVnSfxAudio(event.url, vnIndex);
            });

            if (isDiceRoll) {
                const stepIndex = vnIndex;
                playVnSfxAudio('audio/骰子.MP3', stepIndex, () => {
                    if (resultSound) playVnSfxAudio(resultSound, stepIndex);
                });
            }
        }

        // 获取当前阅读位置在 filteredLogs 中的索引
        function getCurrentReadingIndex() {
            if (viewMode === 'paged') {
                const pages = computePages();
                const page = pages[currentPage - 1];
                return page ? page.start : 0;
            }

            const container = document.getElementById('logMessages');
            const rows = container.querySelectorAll('.message-row');

            for (const row of rows) {
                const rect = row.getBoundingClientRect();
                if (rect.bottom > 0) {
                    const id = row.dataset.id;
                    const idx = filteredLogs.findIndex(
                        msg => String(msg.id) === String(id)
                    );
                    if (idx !== -1) return idx;
                }
            }

            const range = getContinuousRange();
            return range ? range.start : 0;
        }

        function buildVnSteps() {
            vnPortraitMap = {};
            const logIndexById = new Map();

            (logData.logs || []).forEach((msg, index) => {
                if (msg && msg.id !== undefined) {
                    logIndexById.set(String(msg.id), index);
                }
            });

            let currentChapterStart = 0;

            // 记录每个角色第一次出现的头像
            filteredLogs.forEach(msg => {
                if (msg && msg.name && msg.icon && !vnPortraitMap[msg.name]) {
                    vnPortraitMap[msg.name] = msg.icon;
                }
            });

            const steps = [];
            let currentChapterName = '';

            filteredLogs.forEach((msg, index) => {
                if (!msg) return;

                if ((hideChatChannels || vnHideChat) && msg.channel && isChatChannelName(msg.channel)) {
                    return;
                }
                // 绝对位置：在完整 logData.logs 中的序号（从 1 开始）
                // 必须放在最前面，章节分支也要用它
                const logPosition = (msg.id !== undefined && logIndexById.has(String(msg.id)))
                    ? logIndexById.get(String(msg.id)) + 1
                    : index + 1;

                if (msg.isChapter) {
                    const name = (msg.text || '')
                        .replace('=== ', '')
                        .replace(' ===', '')
                        .trim();

                    currentChapterName = name;
                    currentChapterStart = logPosition;

                    steps.push({
                        type: 'chapter',
                        index,
                        position: logPosition,
                        chapterStart: currentChapterStart,
                        chapterName: name,
                        msg
                    });
                    return;
                }

                const isSystem = msg.name &&
                    String(msg.name).toLowerCase() === 'system';

                const portraitUrl = isSystem
                    ? ''
                    : (msg.icon || '');

                let side = null;

                // 只有有立绘的角色才参与左右交替
                if (portraitUrl) {
                    const prevStep = steps[steps.length - 1];

                    if (prevStep && prevStep.type === 'message' && prevStep.portraitUrl) {
                        if (prevStep.msg.name === msg.name) {
                            side = prevStep.side;
                        } else {
                            side = prevStep.side === 'left' ? 'right' : 'left';
                        }
                    } else {
                        side = 'left';
                    }
                }

                // 关键：普通消息也要带上 position / chapterStart
                steps.push({
                    type: isSystem ? 'system' : 'message',
                    index,
                    position: logPosition,
                    chapterStart: currentChapterStart,
                    chapterName: currentChapterName,
                    msg,
                    portraitUrl,
                    side
                });
            });

            return steps;
        }
        let vnOpeningCallback = null;
        let vnFullscreenByOpening = false;
        let vnVimeoPlayer = null;
        function isVnOpeningVisible() {
            const overlay = document.getElementById('vnOpeningOverlay');
            return !!(overlay && overlay.classList.contains('show'));
        }

        function hasVnOpeningVideo() {
            return !!(
                logData &&
                logData.openingVideo &&
                (logData.openingVideo.mp4 || logData.openingVideo.videoId)
            );
        }

        function openVnOpening(callback) {
            const overlay = document.getElementById('vnOpeningOverlay');
            const poster = document.getElementById('vnOpeningPoster');
            const wrap = document.getElementById('vnOpeningIframeWrap');
            const playBtn = document.getElementById('vnOpeningPlayBtn');
            const video = document.getElementById('vnOpeningVideo');

            if (!overlay || !poster || !wrap) {
                if (typeof callback === 'function') callback();
                return;
            }
            vnOpeningCallback = callback || null;
            const ov = logData.openingVideo;

            // ★ 防止 OP 开始前已有 BGM / 音效残留
            stopVnBgm();
            stopVnSfx();

            // 封面
            const videoId = ov && ov.videoId ? String(ov.videoId) : '';
            const posterUrl = ov && ov.poster
                ? ov.poster
                : (videoId ? `https://vumbnail.com/${videoId}.jpg` : '');

            if (posterUrl) {
                poster.src = posterUrl;
                poster.style.display = 'block';
            } else {
                poster.removeAttribute('src');
                poster.style.display = 'none';
            }

            // 重置播放按钮和 iframe
            if (playBtn) playBtn.style.display = 'block';

            wrap.innerHTML = '';
            wrap.classList.remove('show');

            // ★ 关键：显示封面时就开始预加载 MP4
            if (video) {
                if (ov && ov.mp4) {
                    video.style.display = 'none';
                    video.preload = 'auto';
                    video.src = ov.mp4;
                    video.load();
                } else {
                    video.pause();
                    video.removeAttribute('src');
                    video.load();
                    video.style.display = 'none';
                }
            }

            overlay.classList.add('show');
            if (!document.fullscreenElement) {
                vnFullscreenByOpening = true;
                try {
                    requestVnFullscreen();
                } catch (e) {
                    console.warn('[OP] 全屏请求失败:', e);
                }
            }

        }

        function playVnOpening() {
            const poster = document.getElementById('vnOpeningPoster');
            const playBtn = document.getElementById('vnOpeningPlayBtn');
            const wrap = document.getElementById('vnOpeningIframeWrap');
            const video = document.getElementById('vnOpeningVideo');
            const ov = logData.openingVideo;

            if (!ov) return;

            // ===== 优先播放本地 MP4 =====
            if (ov.mp4) {
                if (wrap) {
                    wrap.innerHTML = '';
                    wrap.classList.remove('show');
                }

                if (poster) poster.style.display = 'none';
                if (playBtn) playBtn.style.display = 'none';

                if (!video) {
                    alert('找不到 OP 视频元素');
                    return;
                }

                video.style.display = 'block';
                video.muted = vnMuted;

                if (!video.src) {
                    video.src = ov.mp4;
                }

                video.currentTime = 0;

                video.onended = closeVnOpening;

                video.play().catch(() => {
                    // 播放失败就退回封面 + 播放按钮
                    video.style.display = 'none';
                    if (poster) poster.style.display = 'block';
                    if (playBtn) playBtn.style.display = 'block';
                });

                return;
            }

            // ===== 没有 MP4 才走原来的 Vimeo =====
            if (!wrap) return;

            const videoId = String(ov.videoId || '');
            const hash = (ov.hash || '').trim();

            const params = new URLSearchParams({
                autoplay: '1',
                controls: '0',
                title: '0',
                byline: '0',
                portrait: '0',
                badge: '0',
                pip: '0',
                autopause: '0',
                dnt: '1',
                playsinline: '1'
            });
            if (hash) params.set('h', hash);

            const iframe = document.createElement('iframe');
            iframe.id = 'vnOpeningIframe';
            iframe.src = `https://player.vimeo.com/video/${videoId}?${params.toString()}`;
            iframe.allow = 'autoplay; fullscreen; picture-in-picture';
            iframe.setAttribute('allowfullscreen', '');
            iframe.referrerPolicy = 'strict-origin-when-cross-origin';

            wrap.innerHTML = '';
            wrap.appendChild(iframe);
            wrap.classList.add('show');

            if (poster) poster.style.display = 'none';
            if (playBtn) playBtn.style.display = 'none';

            if (window.Vimeo && window.Vimeo.Player) {
                vnVimeoPlayer = new Vimeo.Player(iframe);
                vnVimeoPlayer.ready().then(() => {
                    vnVimeoPlayer.setVolume(vnMuted ? 0 : 1).catch(() => {});
                    vnVimeoPlayer.setQuality('1080p').catch(() => {});
                    vnVimeoPlayer.play().catch(() => {});
                }).catch(() => {});
                vnVimeoPlayer.on('ended', closeVnOpening);
            }
        }

        function closeVnOpening() {
            const overlay = document.getElementById('vnOpeningOverlay');
            const wrap = document.getElementById('vnOpeningIframeWrap');

            if (overlay) overlay.classList.remove('show');

            if (vnVimeoPlayer) {
                try { vnVimeoPlayer.destroy(); } catch (e) {}
                vnVimeoPlayer = null;
            }
            const video = document.getElementById('vnOpeningVideo');
            if (video) {
                video.pause();
                video.currentTime = 0;
                video.style.display = 'none';
                video.removeAttribute('src');
                video.load();
            }

            if (wrap) {
                wrap.innerHTML = '';
                wrap.classList.remove('show');
            }

            const cb = vnOpeningCallback;
            vnOpeningCallback = null;
            const playBtn = document.getElementById('vnOpeningPlayBtn');
            if (playBtn) playBtn.style.display = 'block';
            if (typeof cb === 'function') cb();
            if (vnFullscreenByOpening &&
                !shouldAutoFullscreen() &&
                document.fullscreenElement) {
                document.exitFullscreen().catch(() => {});
            }

            vnFullscreenByOpening = false;

        }

        function cancelVnOpening() {
            const overlay = document.getElementById('vnOpeningOverlay');
            const wrap = document.getElementById('vnOpeningIframeWrap');
            const video = document.getElementById('vnOpeningVideo');
            if (video) {
                video.pause();
                video.currentTime = 0;
                video.style.display = 'none';
                video.removeAttribute('src');
                video.load();
            }

            if (overlay) overlay.classList.remove('show');

            if (vnVimeoPlayer) {
                try { vnVimeoPlayer.destroy(); } catch (e) {}
                vnVimeoPlayer = null;
            }

            if (wrap) {
                wrap.innerHTML = '';
                wrap.classList.remove('show');
            }

            vnOpeningCallback = null;
        }
        let vnOpSwipeTracking = false;
        let vnOpSwipeStartX = 0;
        let vnOpSwipeStartY = 0;

        function onVnOpeningTouchStart(event) {
            const overlay = document.getElementById('vnOpeningOverlay');
            if (!overlay || !overlay.classList.contains('show')) return;
            if (!event.touches || event.touches.length !== 1) return;

            const touch = event.touches[0];

            // 只有从右边缘开始才算：右侧 8% 或最少 40px
            const edgeWidth = Math.max(40, window.innerWidth * 0.08);
            if (touch.clientX < window.innerWidth - edgeWidth) return;

            vnOpSwipeTracking = true;
            vnOpSwipeStartX = touch.clientX;
            vnOpSwipeStartY = touch.clientY;
        }

        function onVnOpeningTouchEnd(event) {
            if (!vnOpSwipeTracking) return;
            vnOpSwipeTracking = false;

            const overlay = document.getElementById('vnOpeningOverlay');
            if (!overlay || !overlay.classList.contains('show')) return;

            const touch = event.changedTouches && event.changedTouches[0];
            if (!touch) return;

            const dx = vnOpSwipeStartX - touch.clientX; // 向左滑为正
            const dy = Math.abs(touch.clientY - vnOpSwipeStartY);

            // 向左滑超过 60px，且水平距离大于垂直距离
            if (dx > 60 && dx > dy) {
                console.log('[OP] 右边缘左滑，跳过 OP');
                closeVnOpening();
            }
        }

        function onVnOpeningTouchCancel() {
            vnOpSwipeTracking = false;
        }
        (function bindVnOpeningSwipe() {
            const overlay = document.getElementById('vnOpeningOverlay');
            if (!overlay) return;

            overlay.addEventListener('touchstart', onVnOpeningTouchStart, { passive: true });
            overlay.addEventListener('touchend', onVnOpeningTouchEnd, { passive: true });
            overlay.addEventListener('touchcancel', onVnOpeningTouchCancel, { passive: true });
        })();

        function isVnLandscape() {
            // 手机/平板要求宽 > 高；桌面通常天然满足
            return window.innerWidth > window.innerHeight;
        }
        function requestVnFullscreen() {
            // ↓ 新增：进入全屏前记录对话框当前像素高度
            const overlay = document.getElementById('vnOverlay');
            const dialog = document.querySelector('.vn-dialog');
            if (overlay && dialog) overlay.style.setProperty('--vn-dialog-height-px', dialog.offsetHeight + 'px');
            overlay.classList.add('vn-fullscreen');
            const el = document.documentElement;

            console.log('[Fullscreen] enabled =', document.fullscreenEnabled);

            if (!document.fullscreenEnabled) {
                console.warn('[Fullscreen] 浏览器/iframe 不允许全屏');
                return;
            }

            const done = () => showVnFullscreenHint();

            if (el.requestFullscreen) {
                el.requestFullscreen()
                    .then(done)
                    .catch(err => {
                        console.warn('[Fullscreen] 请求失败:', err);
                    });
            } else if (el.webkitRequestFullscreen) {
                el.webkitRequestFullscreen();
                done();
            }
        }


        function showVnFullscreenHint() {
            const hint = document.getElementById('vnFullscreenHint');
            if (!hint) return;

            hint.classList.add('show');
            clearTimeout(hint._timer);
            hint._timer = setTimeout(() => {
                hint.classList.remove('show');
            }, 3000);
        }

        function toggleVnFullscreen() {
            const fsEl = document.fullscreenElement || document.webkitFullscreenElement;

            if (fsEl) {
                document.getElementById('vnOverlay').style.removeProperty('--vn-dialog-height-px');
                document.getElementById('vnOverlay').classList.remove('vn-fullscreen');
                if (document.exitFullscreen) {
                    document.exitFullscreen().catch(() => {});
                } else if (document.webkitExitFullscreen) {
                    document.webkitExitFullscreen();
                }
                return;
            }

            requestVnFullscreen();
        }

        function shouldAutoFullscreen() {
            // 触屏设备或小屏才自动全屏；桌面默认保留页头
            return window.matchMedia('(pointer: coarse)').matches
                || window.innerWidth <= 1024;
        }


        function openVnMode() {
            if (!isVnLandscape()) {
                showVnRotateHint();
                return;
            }          
            const startIndex = getCurrentReadingIndex();
            vnSteps = buildVnSteps();

            if (!vnSteps.length) {
                alert('没有可阅读的消息');
                return;
            }

            let stepIndex = vnSteps.findIndex(s => s.index >= startIndex);
            if (stepIndex === -1) stepIndex = 0;

            vnIndex = stepIndex;

            document.getElementById('vnOverlay').classList.add('show');
            updateVnHideChatUI();
            if (shouldAutoFullscreen()) {
                requestVnFullscreen();
            }

            document.body.classList.add('vn-active');

            document.addEventListener('keydown', vnKeyHandler);
            initVnMediaEvents();
            clearVnForegroundLayers();

            const firstMessageStep = vnSteps.findIndex(step => step.type !== 'chapter');

            // 第一条有正文的消息，跳过空文本消息
            const firstReadableStep = vnSteps.findIndex(step =>
                step.type === 'message' &&
                step.msg &&
                (step.msg.text || '').trim() !== ''
            );

            const atFirstMessage =
                vnIndex === 0 ||
                vnIndex === firstMessageStep;

            if (hasVnOpeningVideo() && atFirstMessage) {
                openVnOpening(() => {
                    vnIndex = firstReadableStep !== -1
                        ? firstReadableStep
                        : (firstMessageStep !== -1 ? firstMessageStep : 0);

                    console.log('[OP] 结束后进入 step:', vnIndex, vnSteps[vnIndex]);

                    renderVnStep();
                });
            } else {
                renderVnStep();
            }

        }


        function closeVnMode() {
            clearVnTimers();
            if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => {});
            }

            document.getElementById('vnOverlay').classList.remove('show');
            document.body.classList.remove('vn-active');

            document.removeEventListener('keydown', vnKeyHandler);

            vnOrientationBlocked = false;
            const hint = document.getElementById('vnRotateHint');
            if (hint) hint.classList.remove('show');
            // 退出对话模式时同时关闭状态面板
            closeStatusPanel();
            // 退出对话模式时停止 BGM
            stopVnBgm();
            stopVnSfx();
            setVnSpeechForStep(null);

            clearVnForegroundLayers();
            cancelVnOpening();
        }

        function toggleVnChapterMenu() {
            setVnLogDrawerOpen(false);
            const logMenu = document.getElementById('vnLogMenu');
            if (logMenu) logMenu.classList.remove('show');

            const menu = document.getElementById('vnChapterMenu');
            if (!menu) return;

            if (menu.classList.contains('show')) {
                menu.classList.remove('show');
                return;
            }

            renderVnChapterMenu();
            menu.classList.add('show');
        }

        function renderVnChapterMenu() {
            const menu = document.getElementById('vnChapterMenu');
            if (!menu) return;

            menu.innerHTML = '';

            const chapterSteps = [];
            vnSteps.forEach((step, index) => {
                if (step.type === 'chapter') {
                    chapterSteps.push({ step, index });
                }
            });

            if (!chapterSteps.length) {
                const empty = document.createElement('div');
                empty.className = 'vn-chapter-empty';
                empty.textContent = '没有章节';
                menu.appendChild(empty);
                return;
            }

            const currentStep = vnSteps[vnIndex];
            const currentChapterName = currentStep ? currentStep.chapterName : '';

            chapterSteps.forEach(({ step, index }) => {
                const btn = document.createElement('button');
                btn.className = 'vn-chapter-item';
                btn.textContent = step.chapterName || '未命名章节';

                if (step.chapterName === currentChapterName) {
                    btn.classList.add('current');
                }

                btn.addEventListener('click', event => {
                    event.stopPropagation();
                    jumpVnChapter(index);
                });

                menu.appendChild(btn);
            });
        }

        function jumpVnChapter(stepIndex) {
            const menu = document.getElementById('vnChapterMenu');
            if (menu) menu.classList.remove('show');

            if (stepIndex < 0 || stepIndex >= vnSteps.length) return;

            vnIndex = stepIndex;
            renderVnStep();
        }

        function clearVnTimers() {
            if (vnTypeTimer) {
                clearInterval(vnTypeTimer);
                vnTypeTimer = null;
            }
            if (vnAutoTimer) {
                clearTimeout(vnAutoTimer);
                vnAutoTimer = null;
            }
            if (vnPageTimer) {
                clearTimeout(vnPageTimer);
                vnPageTimer = null;
            }
        }
        function getVnNextPageDelay() {
            const audio = document.getElementById('vnSpeechAudio');
            if (!audio || !audio.getAttribute('src') || vnSpeechAutoplayFailed
                || audio.ended || !Number.isFinite(audio.duration) || audio.duration <= 0) {
                return 1500;
            }

            const textProgress = Math.min(1, vnTextIndex / Math.max(1, vnCurrentText.length));
            const targetAudioTime = audio.duration * textProgress;
            const currentAudioTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
            return Math.max(1000, (targetAudioTime - currentAudioTime) * 1000);
        }

        function scheduleVnNextPage(delay) {
            if (vnPageTimer) {
                clearTimeout(vnPageTimer);
                vnPageTimer = null;
            }

            const expectedStep = vnIndex;
            const expectedPageStart = vnPageStart;

            vnPageTimer = setTimeout(() => {
                vnPageTimer = null;

                // 用户已经手动翻走，或者已经不是这一页了
                if (!vnHasMoreText) return;
                if (vnTyping) return;
                if (vnIndex !== expectedStep) return;
                if (vnPageStart !== expectedPageStart) return;

                // 只继续文本，不重新 render step，所以立绘不会被清掉
                startVnTyping(vnCurrentText, vnTextIndex);
            }, delay === undefined ? getVnNextPageDelay() : delay);
        }

        function vnKeyHandler(event) {
            const opOverlay = document.getElementById('vnOpeningOverlay');
            const opOpen = opOverlay && opOverlay.classList.contains('show');

            // Esc：优先退出全屏，不关闭 OP / 对话模式
            if (event.key === 'Escape') {
                event.preventDefault();

                const isFullscreen = !!(
                    document.fullscreenElement ||
                    document.webkitFullscreenElement
                );

                if (isFullscreen) {
                    if (document.exitFullscreen) {
                        document.exitFullscreen().catch(() => {});
                    } else if (document.webkitExitFullscreen) {
                        document.webkitExitFullscreen();
                    }
                    return;
                }

                // 不在全屏时，Esc 才关闭 OP
                if (opOpen) {
                    closeVnOpening();
                    return;
                }

                // 没有 OP，Esc 关闭对话模式
                closeVnMode();
                return;
            }

            // OP 打开期间，方向键/空格不响应
            if (opOpen) return;

            if (event.key === 'ArrowRight' || event.key === ' ' || event.key === 'Enter') {
                event.preventDefault();
                nextVn();
            } else if (event.key === 'ArrowLeft') {
                event.preventDefault();
                prevVn();
            }
        }


        function vnHandleClick(event) {
            if (event.target.closest('.vn-log-drawer')) return;

            const chapterMenu = document.getElementById('vnChapterMenu');

            if (chapterMenu &&
                chapterMenu.classList.contains('show') &&
                !event.target.closest('.vn-topbar')) {
                chapterMenu.classList.remove('show');
                return;
            }

            if (event.target.closest('.vn-topbar')) return;

            nextVn();
        }


        function nextVn() {
            // 还在打字：先把当前页打完
            if (vnTyping) {
                completeVnTyping();
                return;
            }

            // 当前消息还有下一页：从对话框顶部继续打
            if (vnHasMoreText) {
                startVnTyping(vnCurrentText, vnTextIndex);
                return;
            }

            // 没有下一页，进入下一条消息
            if (vnIndex >= vnSteps.length - 1) {
                document.getElementById('vnHint').textContent = '已经是最后一句';

                if (vnAutoTimer) {
                    clearTimeout(vnAutoTimer);
                    vnAutoTimer = null;
                }
                return;
            }

            vnIndex++;
            renderVnStep();
        }

        function prevVn() {
            clearVnTimers();

            if (vnIndex <= 0) {
                renderVnStep();
                return;
            }

            vnIndex--;
            renderVnStep();
        }

        function toggleVnMute() {
            vnMuted = !vnMuted;
            updateVnMuteUI();
        }

        function updateVnMuteUI() {
            const btn = document.getElementById('vnMuteBtn');
            if (btn) {
                btn.textContent = vnMuted ? '静音：开' : '静音：关';
            }

            // BGM
            if (vnBgmAudio) {
                vnBgmAudio.muted = vnMuted;
            }

            // 音效
            vnSfxAudios.forEach(audio => {
                audio.muted = vnMuted;
            });
            if (vnBrowserSpeechUtterance) {
                vnBrowserSpeechUtterance.volume = vnMuted ? 0 : 1;
            }

            const speechAudio = document.getElementById('vnSpeechAudio');
            if (speechAudio) {
                speechAudio.muted = vnMuted;
            }

            // OP 本地视频
            const video = document.getElementById('vnOpeningVideo');
            if (video) {
                video.muted = vnMuted;
            }

            // OP Vimeo
            if (vnVimeoPlayer && vnVimeoPlayer.setVolume) {
                vnVimeoPlayer.setVolume(vnMuted ? 0 : 1).catch(() => {});
            }
        }

        function toggleVnAuto() {
            vnAuto = !vnAuto;

            const btn = document.getElementById('vnAutoBtn');
            btn.textContent = vnAuto ? '自动：开' : '自动：关';

            if (vnAuto) {
                if (vnHasMoreText && !vnTyping) {
                    scheduleVnNextPage();
                } else if (!vnTyping) {
                    scheduleVnAuto();
                }
            } else {
                if (vnAutoTimer) {
                    clearTimeout(vnAutoTimer);
                    vnAutoTimer = null;
                }
            }
        }
        function updateVnHideChatUI() {
            const btn = document.getElementById('vnHideChatBtn');
            if (!btn) return;
            btn.textContent = vnHideChat ? '屏蔽闲聊：开' : '屏蔽闲聊：关';
        }

        function toggleVnHideChat() {
            vnHideChat = !vnHideChat;
            updateVnHideChatUI();

            const overlay = document.getElementById('vnOverlay');
            if (!overlay || !overlay.classList.contains('show')) return;

            clearVnTimers();

            // 记住当前所在位置，重建 steps 后尽量回到同一条消息
            const oldStep = vnSteps[vnIndex];
            const anchorId = oldStep && oldStep.msg && oldStep.msg.id !== undefined
                ? String(oldStep.msg.id)
                : null;
            const anchorPosition = oldStep ? (oldStep.position || 0) : 0;
            const wasChapter = !!(oldStep && oldStep.type === 'chapter');

            vnSteps = buildVnSteps();

            if (!vnSteps.length) {
                closeVnMode();
                return;
            }

            // 优先按消息 id 找回；当前消息被屏蔽时，落到它后面的第一条可见消息
            let newIndex = -1;

            if (anchorId !== null) {
                newIndex = vnSteps.findIndex(s =>
                    s.msg && s.msg.id !== undefined && String(s.msg.id) === anchorId
                );
            }

            if (newIndex === -1 && wasChapter) {
                newIndex = vnSteps.findIndex(s =>
                    s.type === 'chapter' && (s.position || 0) === anchorPosition
                );
            }

            if (newIndex === -1) {
                newIndex = vnSteps.findIndex(s => (s.position || 0) >= anchorPosition);
            }

            if (newIndex === -1) newIndex = vnSteps.length - 1;

            vnIndex = Math.max(0, newIndex);
            renderVnStep();

            // 对话列表如果正开着，重建窗口并回到当前句
            const drawer = document.getElementById('vnLogDrawer');
            if (drawer && drawer.classList.contains('show')) {
                renderVnLogMenu(true);
            }
        }

        function scheduleVnAuto(delay) {
            if (!vnAuto) return;

            if (vnAutoTimer) {
                clearTimeout(vnAutoTimer);
                vnAutoTimer = null;
            }

            if (vnTyping || hasActiveVnSfx()) return;
            if (vnBrowserSpeechUtterance && vnBrowserSpeechStepIndex === vnIndex) return;

            const audio = document.getElementById('vnSpeechAudio');
            const hasSpeechAudio = audio && audio.getAttribute('src');
            if (hasSpeechAudio && !vnSpeechAutoplayFailed && !audio.ended) return;
            if (delay === undefined && hasSpeechAudio && !vnSpeechAutoplayFailed) {
                delay = 800;
            }

            const wait = delay !== undefined ? delay : 1200 + vnCurrentText.length * 45;

            vnAutoTimer = setTimeout(() => {
                vnAutoTimer = null;
                if (vnAuto) nextVn();
            }, wait);
        }

        function hasActiveVnSfx() {
            return vnSfxAudios.some(audio =>
                audio._vnPlaybackStarted === true && !audio.ended && !audio.error
            );
        }

        function renderVnStep() {
            // 状态面板实时同步变量变化
            refreshCharDisplay();
            const panel = document.getElementById('charStatusPanel');
            if (panel && panel.style.display !== 'none' && panel.offsetParent !== null) {
                renderStatusPanel();
            }

            clearVnTimers();
            clearVnTimers();
            refreshVnLogMenuCurrent();
            const chapterMenu = document.getElementById('vnChapterMenu');
            if (chapterMenu) chapterMenu.classList.remove('show');

            const logMenu = document.getElementById('vnLogMenu');
            if (logMenu) logMenu.classList.remove('show');

            let step = vnSteps[vnIndex];

            if (!step) {
                vnIndex = 0;
                step = vnSteps[vnIndex];
            }

            if (!step) {
                console.warn('[VN] 没有任何可显示的 step');
                return;
            }

            const stepIndex = vnIndex;
            preloadUpcomingVnImages();
            setVnSpeechForStep(step);
            updateVnLogDrawerBackground(); 
            const overlay = document.getElementById('vnOverlay');
            const bg = document.getElementById('vnBg');
            const bgNext = document.getElementById('vnBgNext');
            const dialog = document.getElementById('vnDialog');
            const chapterCard = document.getElementById('vnChapterCard');
            const imageStage = document.getElementById('vnImageStage');
            const stageImage = document.getElementById('vnStageImage');
            const extendImageOverlay = document.getElementById('vnExtendImageOverlay');
            const extendImageEl = document.getElementById('vnExtendImage');

            // 新增：渲染左右立绘
            renderVnPortraits(step);
            // 每次切换步骤先取消加暗
            bg.classList.remove('chat-dim');
            if (bgNext) bgNext.classList.remove('chat-dim');
            // 每次切换步骤，先把图片层收起来
            imageStage.classList.remove('show');
            stageImage.onload = null;
            stageImage.onerror = null;
            stageImage.removeAttribute('src');
            extendImageOverlay.classList.remove('show');
            extendImageEl.onload = null;
            extendImageEl.onerror = null;
            extendImageEl.removeAttribute('src');

            // 应用背景切换事件
            applyVnBackgroundForStep(step);
            applyVnForegroundForStep(step); 
            // 应用 BGM 切换事件
            applyBgmForPosition(step.position || 0);

            applySfxForPosition(step.position || 0, step);

            // 章节卡
            if (step.type === 'chapter') {
                chapterCard.classList.add('show');
                dialog.style.display = 'none';

                document.getElementById('vnChapterName').textContent =
                    step.chapterName || '新章节';

                vnTyping = false;
                vnCurrentText = '';

                if (vnAuto) scheduleVnAuto(2000);
                return;
            }


            chapterCard.classList.remove('show');
            dialog.style.display = '';   // 清掉内联样式，回到 CSS 的 flex

            const msg = step.msg;

            // 旁白
            if (step.type === 'system') {
                dialog.className = 'vn-dialog system';
                const nameEl = document.getElementById('vnName');
                nameEl.textContent = '';
                nameEl.style.display = 'none';   // 不显示“旁白”这个词

                document.getElementById('vnExtend').style.display = 'none';

                startVnTyping(msg.text || '');
                return;
            }


            // 普通消息
            const isChat = isChatChannelName(msg.channel);

            // 闲聊时背景加暗，其他频道不加暗
            bg.classList.toggle('chat-dim', isChat);
            if (bgNext) bgNext.classList.toggle('chat-dim', isChat);

            // 对话框不再加 chat 类
            dialog.className = 'vn-dialog';

            const nameEl = document.getElementById('vnName');
            nameEl.style.display = '';          // ← 从旁白分支恢复角色名显示
            nameEl.textContent = msg.name || '未知角色';
            nameEl.style.color =
                msg.color ||
                (logData.characterRules && logData.characterRules[msg.name]
                    ? logData.characterRules[msg.name].nameColor
                    : '#ffffff');

            if (msg.to) {
                nameEl.textContent += ` > @${msg.to}`;
            }



            // 骰子/扩展信息
            const extendText = getFormattedExtendText(msg) || '';
            const extendEl = document.getElementById('vnExtend');
            extendEl.textContent = extendText;
            extendEl.style.display = extendText ? 'block' : 'none';
            extendEl.style.visibility = 'hidden';
            // 大成功/大失败的图片：居中最高层显示
            if (msg.dice || msg.extend) {
                const resultType = getExtendResultType(msg);
                const resultImage = getExtendImage(resultType);

                if (resultImage) {
                    extendImageEl.onload = () => {
                        if (vnIndex === stepIndex) extendImageOverlay.classList.add('show');
                    };
                    extendImageEl.onerror = () => {
                        if (vnIndex !== stepIndex) return;
                        extendImageOverlay.classList.remove('show');
                        console.warn('[VN] 判定图片加载失败:', resultImage);
                    };
                    extendImageEl.src = resultImage;
                    if (extendImageEl.complete && extendImageEl.naturalWidth > 0) {
                        extendImageOverlay.classList.add('show');
                    }
                }
            }

            // 消息内图片：居中材料展示
            if (msg.messageImage) {
                stageImage.onload = () => {
                    if (vnIndex === stepIndex) imageStage.classList.add('show');
                };
                stageImage.onerror = () => {
                    if (vnIndex !== stepIndex) return;
                    imageStage.classList.remove('show');
                    console.warn('[VN] 材料图片加载失败:', msg.messageImage);
                };
                stageImage.src = msg.messageImage;
                if (stageImage.complete && stageImage.naturalWidth > 0) {
                    imageStage.classList.add('show');
                }

                const frame = imageStage.querySelector('.vn-image-frame');
                if (frame) {
                    // 闲聊频道不显示黑色底框
                    frame.classList.toggle('no-frame', isChatChannelName(msg.channel));
                }
            }

            startVnTyping(msg.text || '');
        }

        function stopVnBrowserSpeech() {
            const synthesis = window.speechSynthesis;
            vnBrowserSpeechUtterance = null;
            vnBrowserSpeechStepIndex = -1;
            if (synthesis && typeof synthesis.cancel === 'function') {
                synthesis.cancel();
            }
        }

        function getVnBrowserSpeechText(step) {
            if (!step || !step.msg) return '';
            const message = step.msg;
            if (step.type === 'system') {
                return typeof message.text === 'string' ? message.text.trim() : '';
            }
            if (!message.dice && !message.extend) return '';

            return [message.text, getFormattedExtendText(message)]
                .filter(value => typeof value === 'string' && value.trim())
                .join('。');
        }

        function setVnSpeechForStep(step) {
            stopVnBrowserSpeech();
            const message = step && step.msg ? step.msg : null;
            const speechText = getVnBrowserSpeechText(step);
            const synthesis = window.speechSynthesis;
            const SpeechUtterance = window.SpeechSynthesisUtterance;

            if (!speechText || !synthesis || typeof SpeechUtterance !== 'function') {
                setVnSpeechAudio(message);
                return;
            }

            setVnSpeechAudio(null);
            const stepIndex = vnIndex;
            const utterance = new SpeechUtterance(speechText);
            utterance.lang = document.documentElement.lang || 'zh-CN';
            utterance.volume = vnMuted ? 0 : 1;
            vnBrowserSpeechUtterance = utterance;
            vnBrowserSpeechStepIndex = stepIndex;

            utterance.onstart = () => {
                if (vnBrowserSpeechUtterance === utterance) scheduleVnAuto();
            };
            utterance.onend = () => {
                if (vnBrowserSpeechUtterance !== utterance) return;
                vnBrowserSpeechUtterance = null;
                vnBrowserSpeechStepIndex = -1;
                scheduleVnAuto(800);
            };
            utterance.onerror = event => {
                if (vnBrowserSpeechUtterance !== utterance) return;
                vnBrowserSpeechUtterance = null;
                vnBrowserSpeechStepIndex = -1;
                if (event.error !== 'canceled') {
                    console.warn('[VN] 浏览器语音朗读失败:', event.error);
                }
                scheduleVnAuto(800);
            };

            try {
                synthesis.speak(utterance);
            } catch (error) {
                vnBrowserSpeechUtterance = null;
                vnBrowserSpeechStepIndex = -1;
                console.error('[VN] 无法启动浏览器语音朗读:', error);
                setVnSpeechAudio(message);
            }
        }

        function setVnSpeechAudio(message) {
            const audio = document.getElementById('vnSpeechAudio');
            if (!audio) return;

            const stepIndex = vnIndex;
            vnSpeechAutoplayFailed = false;
            audio.onended = null;
            audio.onerror = null;
            audio.onplay = null;
            audio.pause();
            audio.removeAttribute('src');
            audio.hidden = true;

            const url = message && message.ttsDisabled !== true && typeof message.ttsAudioUrl === 'string'
                ? message.ttsAudioUrl.trim()
                : '';
            if (!url) {
                audio.load();
                return;
            }

            audio.src = url;
            audio.muted = vnMuted;
            audio.load();

            audio.onended = () => {
                if (vnIndex !== stepIndex || !vnAuto || vnTyping) return;
                scheduleVnAuto(800);
            };
            audio.onplay = () => {
                vnSpeechAutoplayFailed = false;
                if (vnAutoTimer && !vnTyping && !vnHasMoreText) {
                    clearTimeout(vnAutoTimer);
                    vnAutoTimer = null;
                }
            };
            audio.onerror = () => {
                handleVnSpeechPlaybackFailure(audio, stepIndex, new Error('音频加载失败'));
            };

            const playPromise = audio.play();
            if (playPromise && typeof playPromise.catch === 'function') {
                playPromise.catch(error => {
                    handleVnSpeechPlaybackFailure(audio, stepIndex, error);
                });
            }
        }

        function handleVnSpeechPlaybackFailure(audio, stepIndex, error) {
            if (error && error.name === 'AbortError') return;
            if (audio !== document.getElementById('vnSpeechAudio') || vnIndex !== stepIndex) return;
            if (vnSpeechAutoplayFailed) return;

            vnSpeechAutoplayFailed = true;
            const mediaError = audio.error;
            const mediaErrorLabels = {
                1: '加载中止',
                2: '网络错误',
                3: '解码失败',
                4: '格式或媒体源不支持'
            };
            const failureReason = mediaError
                ? `语音加载失败（${mediaErrorLabels[mediaError.code] || '未知媒体错误'}，代码 ${mediaError.code}）`
                : error && error.name === 'NotAllowedError'
                    ? '浏览器阻止了语音自动播放'
                    : `语音播放失败（${error && error.name ? error.name : '未知错误'}）`;
            console.warn('[VN] 语音自动播放失败:', {
                error,
                src: audio.currentSrc || audio.src,
                mediaError,
                mediaErrorCode: mediaError && mediaError.code,
                mediaErrorMessage: mediaError && mediaError.message,
                networkState: audio.networkState,
                readyState: audio.readyState
            });
            const hint = document.getElementById('vnHint');
            if (hint) {
                hint.textContent = `${failureReason}，自动推进将按文本节奏继续`;
            }
            if (vnAuto && !vnTyping) {
                if (vnHasMoreText) scheduleVnNextPage();
                else scheduleVnAuto();
            }
        }

        function setVnPortraitSlot(slotId, url, dimmed) {
            const slot = document.getElementById(slotId);
            if (!slot) return;

            const img = slot.querySelector('img');

            if (!url) {
                slot.style.display = 'none';
                if (img) img.removeAttribute('src');
                slot.classList.remove('dimmed');
                return;
            }

            slot.style.display = 'flex';
            slot.classList.toggle('dimmed', !!dimmed);

            if (img) img.src = url;
        }

        function renderVnPortraits(step) {
            const leftId = 'vnPortraitLeft';
            const rightId = 'vnPortraitRight';

            // 先清空两边
            setVnPortraitSlot(leftId, '', false);
            setVnPortraitSlot(rightId, '', false);

            if (step.type !== 'message') return;

            // 当前消息没有立绘：两边都不显示
            if (!step.portraitUrl) return;

            const currentSlotId = step.side === 'right' ? rightId : leftId;
            setVnPortraitSlot(currentSlotId, step.portraitUrl, false);

            // 只看紧挨着的上一条消息
            const prevStep = vnSteps[vnIndex - 1];

            // ★ 上一条是闲聊、且当前不是闲聊：不保留闲聊的立绘
            if (
                prevStep &&
                prevStep.type === 'message' &&
                isChatChannelName(prevStep.msg.channel) &&
                !isChatChannelName(step.msg.channel)
            ) {
                return;
            }

            // 正常情况：上一条是不同角色就保留为半透明
            if (
                prevStep &&
                prevStep.type === 'message' &&
                prevStep.portraitUrl &&
                prevStep.msg.name !== step.msg.name
            ) {
                const prevSlotId = prevStep.side === 'right' ? rightId : leftId;
                setVnPortraitSlot(prevSlotId, prevStep.portraitUrl, true);
            }
        }


        function startVnTyping(text, startOffset = 0) {
            clearVnTimers();

            const textEl = document.getElementById('vnText');
            const extendEl = document.getElementById('vnExtend');
            const hintEl = document.getElementById('vnHint');

            vnCurrentText = text || '';
            vnPageStart = Math.max(0, startOffset);
            vnTextIndex = vnPageStart;
            vnHasMoreText = false;
            vnTyping = true;

            textEl.textContent = '';

            if (extendEl) {
                extendEl.style.visibility = 'hidden';
            }
            if (hintEl) {
                hintEl.textContent = '点击继续 / 空格';
            }

            if (!vnCurrentText || vnTextIndex >= vnCurrentText.length) {
                completeVnTyping();
                return;
            }

            typeVnNextChar();
        }

        function typeVnNextChar() {
            if (!vnTyping) return;

            const textEl = document.getElementById('vnText');
            const hintEl = document.getElementById('vnHint');

            if (vnTextIndex >= vnCurrentText.length) {
                completeVnTyping();
                return;
            }

            vnTextIndex++;
            textEl.textContent = vnCurrentText.slice(vnPageStart, vnTextIndex);

            // 当前页已经装不下了
            if (textEl.scrollHeight > textEl.clientHeight + 1) {
                // 退回一个字，保证不超出边框
                vnTextIndex--;
                textEl.textContent = vnCurrentText.slice(vnPageStart, vnTextIndex);

                vnTyping = false;
                vnHasMoreText = vnTextIndex < vnCurrentText.length;

                if (hintEl) hintEl.textContent = '即将继续…';
                scheduleVnNextPage();
                return;

            }

            vnTypeTimer = setTimeout(typeVnNextChar, 30);
        }

        function completeVnTyping() {
            if (vnTypeTimer) {
                clearInterval(vnTypeTimer);
                vnTypeTimer = null;
            }

            const textEl = document.getElementById('vnText');
            const extendEl = document.getElementById('vnExtend');
            const hintEl = document.getElementById('vnHint');

            // 快速填满当前页，遇到溢出就停下
            while (vnTextIndex < vnCurrentText.length) {
                vnTextIndex++;
                textEl.textContent = vnCurrentText.slice(vnPageStart, vnTextIndex);

                if (textEl.scrollHeight > textEl.clientHeight + 1) {
                    vnTextIndex--;
                    textEl.textContent = vnCurrentText.slice(vnPageStart, vnTextIndex);

                    vnTyping = false;
                    vnHasMoreText = vnTextIndex < vnCurrentText.length;

                    if (hintEl) hintEl.textContent = '即将继续…';
                    scheduleVnNextPage();
                    return;
                }
            }

            // 整段已经打完
            vnTyping = false;
            vnHasMoreText = false;
            textEl.textContent = vnCurrentText.slice(vnPageStart);

            if (extendEl) {
                extendEl.style.visibility = 'visible';
            }
            if (hintEl) {
                hintEl.textContent = '点击继续 / 空格';
            }

            if (vnAuto) {
                scheduleVnAuto();
            }
        }

        function initChapterImages() {
            chapterImageMap = {};
            
            // 从logData.chapters中读取每个章节的图片设置
            if (logData.chapters && Array.isArray(logData.chapters)) {
                logData.chapters.forEach(chapter => {
                    chapterImageMap[chapter.name] = {
                        rightImage: chapter.rightImage || '',
                        background: chapter.backgroundImage || ''
                    };
                });
            }
            
            // 如果没有设置某章节的图片，使用默认图片
            const defaultImage =
                logData.websiteSettings?.rightFloatingImage ||
                logData.rightFloatingImage ||
                '';

            const defaultBackground = '';   // 没有设置章节背景时就不要硬塞本地图片

            
            // 确保每个章节都有默认图片
            chapters.forEach(chapter => {
                if (!chapterImageMap[chapter.name]) {
                    chapterImageMap[chapter.name] = {
                        rightImage: defaultImage,
                        background: defaultBackground
                    };
                } else {
                    // 如果章节设置了图片但为空，使用默认
                    if (!chapterImageMap[chapter.name].rightImage) {
                        chapterImageMap[chapter.name].rightImage = defaultImage;
                    }
                    if (!chapterImageMap[chapter.name].background) {
                        chapterImageMap[chapter.name].background = defaultBackground;
                    }
                }
            });
            // 没有章节时，也要应用默认右侧图片
            if (chapters.length === 0) {
                const rightEl = document.getElementById('rightFloatingImage');
                if (rightEl) {
                    rightEl.style.backgroundImage = defaultImage
                        ? `url('${defaultImage}')`
                        : 'none';
                }
            }

            console.log('章节图片初始化完成:', chapterImageMap);
        }
            
        function updateChapterImages() {
            const currentChapter = currentRenderedChapter;

            if (!currentChapter) {
                console.warn('当前没有可用的章节，跳过章节图片更新');
                return;
            }
            
            console.log('当前章节:', currentChapter.name);
            console.log('章节图片映射:', chapterImageMap);
            
            if (currentChapter && chapterImageMap[currentChapter.name]) {
                const images = chapterImageMap[currentChapter.name];
                
                console.log('获取到的图片:', images);
                
                // 更新网页背景
                if (images.background) {
                    const pageBg = document.getElementById('pageBackground');
                    if (!pageBg) return;

                    const newBg = `url('${images.background}')`;
                    const currentBg = pageBg.style.backgroundImage;

                    if (currentBg !== newBg &&
                        currentBg !== `url("${images.background}")`) {

                        pageBg.style.transition = 'background-image 0.8s ease';
                        pageBg.style.backgroundImage = newBg;
                        pageBg.style.backgroundSize = 'cover';
                        pageBg.style.backgroundPosition = 'center';
                        pageBg.style.backgroundRepeat = 'no-repeat';

                        console.log('应用了新背景图片');
                    }
                }

                
                // 更新右侧图片（只有在图片展开状态下才更新）
                if (!isImageCollapsed && images.rightImage) {
                    const rightImageElement = document.getElementById('rightFloatingImage');
                    const newImageUrl = `url('${images.rightImage}')`;
                    const currentImageUrl = rightImageElement.style.backgroundImage;
                    
                    console.log('当前右侧图片:', currentImageUrl);
                    console.log('新右侧图片:', newImageUrl);
                    
                    // 检查是否是同一张图片
                    if (newImageUrl !== currentImageUrl && 
                        newImageUrl !== rightImageElement.style.backgroundImage) {
                        
                        // 如果不是同一张图片，添加淡入淡出效果
                        rightImageElement.style.transition = 'opacity 0.5s ease';
                        rightImageElement.style.opacity = '0';
                        
                        setTimeout(() => {
                            rightImageElement.style.backgroundImage = newImageUrl;
                            rightImageElement.style.opacity = '0.9';
                            rightImageElement.style.filter = 'drop-shadow(2px 4px 8px rgba(0,0,0,0.4))';
                            console.log('应用了新右侧图片');
                        }, 300);
                    } else {
                        // 如果是同一张图片，直接设置不透明度（确保可见）
                        rightImageElement.style.opacity = '0.9';
                    }
                    
                    currentRightImageUrl = images.rightImage;
                }
            } else {
                console.log('未找到当前章节或章节图片映射');
            }
        }

        // 添加背景图片切换的CSS过渡效果
        function addBackgroundTransitions() {
            // 在CSS中添加过渡效果
            const style = document.createElement('style');
            style.textContent = `
                #pageBackground {
                    transition: background-image 0.8s ease !important;
                }

                .floating-image-right {
                    transition: background-image 0.5s ease, opacity 0.5s ease !important;
                }
            `;
            document.head.appendChild(style);
        }

        function toggleRightImage() {
            const image = document.getElementById('rightFloatingImage');
            const button = document.getElementById('toggleImageBtn');
            
            isImageCollapsed = !isImageCollapsed;
            
            if (isImageCollapsed) {
                // 收起图片
                image.classList.add('collapsed');
                button.innerHTML = '▶';
                button.title = "展开图片";
                button.classList.add('collapsed');
                // 收起时降低不透明度
                image.style.opacity = '0';
            } else {
                // 展开图片
                image.classList.remove('collapsed');
                button.innerHTML = '◀';
                button.title = "收起图片";
                button.classList.remove('collapsed');
                // 展开时恢复不透明度，并更新当前章节图片
                setTimeout(() => {
                    image.style.opacity = '0.9';
                    // 确保显示当前章节的图片
                    const currentChapter = currentRenderedChapter;
                    if (currentChapter && chapterImageMap[currentChapter.name]) {
                        const images = chapterImageMap[currentChapter.name];
                        if (images.rightImage) {
                            image.style.backgroundImage = `url('${images.rightImage}')`;
                        }
                    }
                }, 100);
            }
            
            // 保存状态到localStorage
            localStorage.setItem('rightImageCollapsed', isImageCollapsed.toString());
        }

        // 页面加载时检查之前的状态
        function loadImageState() {
            const savedState = localStorage.getItem('rightImageCollapsed');
            if (savedState === 'true') {
                // 如果之前是收起状态，应用收起状态
                const image = document.getElementById('rightFloatingImage');
                const button = document.getElementById('toggleImageBtn');
                
                isImageCollapsed = true;
                image.classList.add('collapsed');
                button.innerHTML = '▶';
                button.title = "展开图片";
                button.classList.add('collapsed');
                image.style.opacity = '0';
            } else {
                isImageCollapsed = false;
            }
        }

        // 在页面加载完成后调用
        window.addEventListener('DOMContentLoaded', function() {
            setTimeout(loadImageState, 100);
        });
        // ========== 统一分页计算 ==========
        // 规则：章节消息强制另起一页；每页最多 pageSize 条
        function computePages() {
            const pages = [];
            let i = 0;
            const n = filteredLogs.length;
            while (i < n) {
                const start = i;
                let count = 0;
                while (i < n && count < pageSize) {
                    // 章节消息若不是本页第一条，则本页在此结束（章节归新页）
                    if (count > 0 && filteredLogs[i].isChapter) {
                        break;
                    }
                    i++;
                    count++;
                }
                pages.push({ start, end: i - 1, count: i - start });
            }
            return pages;
        }

        // 根据 filteredLogs 中的索引找到页号
        // 保留同名函数，只是换成基于 computePages 的实现
        function calculatePageForMessage(messageIndex) {
            const pages = computePages();
            for (let i = 0; i < pages.length; i++) {
                if (messageIndex >= pages[i].start && messageIndex <= pages[i].end) {
                    return i + 1;
                }
            }
            return pages.length || 1;
        }
        // 闲聊折叠功能
        function toggleChatCollapse() {
            const checkbox = document.getElementById('collapseChatCheckbox');
            if (!checkbox) return;

            collapseChatChannels = checkbox.checked;

            // 全局切换时清空单组的手动状态
            collapsedChannelGroups.clear();
            expandedChannelGroups.clear();

            renderView(false);
        }
        // 隐藏所有闲聊频道
        function toggleHideChatChannels() {
            const checkbox = document.getElementById('hideChatCheckbox');
            if (!checkbox) return;

            hideChatChannels = checkbox.checked;

            // 按当前模式重新渲染，但保留连续模式已加载数量
            renderView(false);
        }
        // 从URL获取日志文件
        function getLogFileFromUrl() {
            const urlParams = new URLSearchParams(window.location.search);
            return urlParams.get('log') || 'data/log1.json';
        }

        // ===== 对话主题：从日志 JSON 读取（由日志编辑器保存） =====
        function applyVnTheme(theme) {
            vnTheme = theme || 'default';
            const overlay = document.getElementById('vnOverlay');
            if (overlay) {
                const themes = ['default', 'archive', 'manuscript', 'theater', 'glitch', 'newspaper'];
                themes.forEach(name => overlay.classList.toggle('vn-theme-' + name, name === vnTheme));
            }
        }

        function initVnTheme() {
            const theme = (logData && logData.websiteSettings && logData.websiteSettings.vnDialogTheme) || 'default';
            applyVnTheme(theme);
        }

        function applyVnOrnament() {
            const img = document.getElementById('vnDialogOrnament');
            if (!img) return;
            const settings = (logData && logData.websiteSettings) || {};
            const url = settings.vnDialogCornerImage || '';

            // 上/下边缘位置：相对对话框上边缘，正=在上方，负=在下方
            const topRaw = Number(settings.vnDialogOrnamentTop);
            const bottomRaw = Number(settings.vnDialogOrnamentBottom);
            const topOffset = Number.isFinite(topRaw) ? topRaw : 15;
            const bottomOffset = Number.isFinite(bottomRaw) ? bottomRaw : -15;

            if (url && url.trim()) {
                img.src = url.trim();
                img.style.display = 'block';
            } else {
                img.removeAttribute('src');
                img.style.display = 'none';
            }

            // 上边缘到对话框上缘的距离；总高度 = 上边缘 - 下边缘
            img.style.top = `calc(var(--vn-dialog-height) * ${-topOffset / 100})`;
            img.style.height = `calc(var(--vn-dialog-height) * ${(topOffset - bottomOffset) / 100})`;
        }

        function applyVnDialogBackground() {
            const dialog = document.getElementById('vnDialog');
            if (!dialog) return;
            const settings = (logData && logData.websiteSettings) || {};
            if (settings.vnDialogBgCustom) {
                const color = settings.vnDialogBgColor || '#000000';
                const opacityRaw = Number(settings.vnDialogBgOpacity);
                const opacityValue = Number.isFinite(opacityRaw) ? Math.min(100, Math.max(0, opacityRaw)) : 80;
                dialog.style.setProperty('--vn-dialog-bg', hexToRgba(color, opacityValue / 100));
            } else {
                dialog.style.removeProperty('--vn-dialog-bg');
            }
        }

        // ===== 角色档案展示面板 =====
        let charBaseData = [];           // 基础角色数据（原始 JSON，含 _logName）
        let charListData = [];           // 展示用数据（应用了 HP/WP/SAN 变化）
        let charCurrentIndex = -1;
        let charLogNameMap = new Map();  // 日志角色名（勾选列表里的 name）→ 角色对象
        let charLoaded = false;          // 基础数据是否已加载
        let charLoadPromise = null;      // 防止并发加载导致同一角色被重复 push（“两条”bug）

        const CHAR_ATTRIBUTES = [
            { key: 'str', name: '力量', abbr: 'STR' },
            { key: 'con', name: '体质', abbr: 'CON' },
            { key: 'dex', name: '敏捷', abbr: 'DEX' },
            { key: 'int', name: '智力', abbr: 'INT' },
            { key: 'pow', name: '意志', abbr: 'POW' },
            { key: 'cha', name: '魅力', abbr: 'CHA' }
        ];
        const CHAR_VARIABLE = [
            { key: 'hp', name: '体力', abbr: 'HP' },
            { key: 'wp', name: '毅力', abbr: 'WP' },
            { key: 'san', name: '理智', abbr: 'SAN' }
        ];
        const CHAR_SKILLS = [
            { key: 'accounting', name: '会计学' },
            { key: 'alertness', name: '警觉' },
            { key: 'anthropology', name: '人类学' },
            { key: 'archaeology', name: '考古学' },
            { key: 'art', name: '艺术' },
            { key: 'artillery', name: '炮术' },
            { key: 'athletics', name: '运动' },
            { key: 'bureaucracy', name: '行政' },
            { key: 'computerScience', name: '计算机科学' },
            { key: 'craft', name: '工艺' },
            { key: 'criminology', name: '犯罪学' },
            { key: 'demolitions', name: '爆破' },
            { key: 'disguise', name: '乔装' },
            { key: 'dodge', name: '闪避' },
            { key: 'drive', name: '机动车驾驶' },
            { key: 'firearms', name: '射击' },
            { key: 'firstAid', name: '急救' },
            { key: 'foreignLanguage', name: '外语' },
            { key: 'forensics', name: '法证学' },
            { key: 'heavyMachinery', name: '重型机械' },
            { key: 'heavyWeapons', name: '重型武器' },
            { key: 'history', name: '历史' },
            { key: 'humint', name: '人源情报' },
            { key: 'law', name: '法律' },
            { key: 'medicine', name: '医学' },
            { key: 'meleeWeapons', name: '近战武器' },
            { key: 'militaryScience', name: '军事科学' },
            { key: 'navigate', name: '导航' },
            { key: 'occult', name: '神秘学' },
            { key: 'persuade', name: '说服' },
            { key: 'pharmacy', name: '药学' },
            { key: 'pilot', name: '特种载具' },
            { key: 'psychotherapy', name: '精神治疗' },
            { key: 'ride', name: '骑术' },
            { key: 'science', name: '科学' },
            { key: 'search', name: '搜寻' },
            { key: 'sigint', name: '信号情报' },
            { key: 'stealth', name: '潜藏' },
            { key: 'surgery', name: '手术' },
            { key: 'survival', name: '生存' },
            { key: 'swim', name: '游泳' },
            { key: 'unarmedCombat', name: '徒手搏斗' },
            { key: 'unnatural', name: '非自然知识' }
        ];

        function escapeHtml(s) {
            return String(s == null ? '' : s)
                .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
        }

        function nl2p(s) {
            return escapeHtml(s).replace(/\r\n/g, '\n').split('\n').map(line => '<div class="char-p">' + (line || '&nbsp;') + '</div>').join('');
        }

        async function ensureCharDataLoaded() {
            if (charLoaded) return charBaseData.length > 0;
            if (charLoadPromise) return charLoadPromise;
            charLoadPromise = (async () => {
                const entries = getLogCharacterEntries();
                if (!entries.length) { charLoaded = true; return false; }
                const loaded = [];
                const seenFiles = new Set();
                try {
                    for (const entry of entries) {
                        const file = entry.file;
                        if (!file || seenFiles.has(file)) continue;
                        try {
                            const res = await fetch('character/' + encodeURIComponent(file), { cache: 'no-store' });
                            if (!res.ok) continue;
                            const data = await res.json();
                            if (data && typeof data === 'object' && !Array.isArray(data)) {
                                data._logName = entry.name || '';
                                loaded.push(data);
                                seenFiles.add(file);
                            }
                        } catch (e) { /* 跳过单个文件读取失败 */ }
                    }
                } catch (e) { /* ignore */ }
                charBaseData = loaded;   // 一次性赋值，避免并发时交错 push 出重复项
                charLoaded = true;
                return charBaseData.length > 0;
            })();
            return charLoadPromise;
        }

        function refreshCharDisplay() {
            charListData = JSON.parse(JSON.stringify(charBaseData));
            charLogNameMap = new Map();
            charListData.forEach(c => {
                if (c._logName) charLogNameMap.set(normalizeCharName(c._logName), c);
            });
            applyVariableChanges(getCurrentVnPosition());
            // 按敏捷（DEX）从高到低排序，角色列表与左上角状态面板一致
            charListData.sort((a, b) => {
                const da = Number((a.attributes && a.attributes.dex && a.attributes.dex.value)) || 0;
                const db = Number((b.attributes && b.attributes.dex && b.attributes.dex.value)) || 0;
                return db - da;
            });
        }

        async function openCharPanel() {
            const overlay = document.getElementById('charPanelOverlay');
            if (!overlay) return;
            overlay.classList.add('show');
            if (!(await ensureCharDataLoaded())) {
                document.getElementById('charList').innerHTML =
                    '<div class="char-list-empty">本日志未配置角色信息。</div>';
                document.getElementById('charCard').innerHTML = '';
                return;
            }
            refreshCharDisplay();
            renderCharList();
            if (charCurrentIndex < 0 || charCurrentIndex >= charListData.length) charCurrentIndex = 0;
            selectChar(charCurrentIndex);
        }

        function closeCharPanel() {
            const overlay = document.getElementById('charPanelOverlay');
            if (overlay) overlay.classList.remove('show');
        }

        function renderStatusPanel() {
            const list = charListData.slice().sort((a, b) => {
                const da = Number((a.attributes && a.attributes.dex && a.attributes.dex.value)) || 0;
                const db = Number((b.attributes && b.attributes.dex && b.attributes.dex.value)) || 0;
                return db - da;   // 敏捷从高到低
            });
            const el = document.getElementById('charStatusList');
            if (!el) return;
            if (!list.length) {
                el.innerHTML = '<div class="char-status-empty">暂无角色</div>';
                return;
            }
            el.innerHTML = list.map(c => {
                const v = c.variable || {};
                const avatarImg = c.avatar
                    ? '<img src="' + escapeHtml(c.avatar) + '" alt="">'
                    : escapeHtml((c.name || c.code || '角').charAt(0));
                const makeBar = (obj, abbr) => {
                    const cur = Number(obj && obj.value);
                    const max = Number(obj && obj.max);
                    if (!obj || cur == null || cur === '' || max == null || max === '' || max <= 0) return '';
                    const pct = Math.min(100, Math.max(0, cur / max * 100));
                    return '<div class="stat-bar">' +
                        '<div class="bar-label"><span>' + abbr + '</span><span>' + cur + ' / ' + max + '</span></div>' +
                        '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%"></div></div>' +
                    '</div>';
                };
                const sanMax = Number((v.san && v.san.max)) || 0;
                const bpNum = Number(v.breakingPoint);
                const bpPct = (Number.isFinite(bpNum) && sanMax > 0) ? Math.min(100, Math.max(0, bpNum / sanMax * 100)) : NaN;
                const bpLine = Number.isFinite(bpPct)
                    ? '<div class="bar-bp-line" style="left:' + bpPct + '%"></div>'
                    : '';
                const bpMarker = Number.isFinite(bpPct)
                    ? '<div class="stat-bp-marker" style="left:' + bpPct + '%"><div class="stat-bp-tri">▲</div><div class="stat-bp-label">BP <span class="bp-num">' + escapeHtml(v.breakingPoint) + '</span></div></div>'
                    : '';
                const hpBar = makeBar(v.hp, 'HP');
                const wpBar = makeBar(v.wp, 'WP');
                const sanBar = '<div class="stat-bar stat-bar-san">' +
                    '<div class="bar-label"><span>SAN</span><span>' + (v.san ? v.san.value : '') + ' / ' + (v.san ? v.san.max : '') + '</span></div>' +
                    '<div class="bar-track"><div class="bar-fill" style="width:' + Math.min(100, Math.max(0, Number(v.san && v.san.value) / sanMax * 100)) + '%"></div>' + bpLine + '</div>' +
                    bpMarker +
                '</div>';
                return '<div class="char-status-item">' +
                    '<span class="avatar">' + avatarImg + '</span>' +
                    '<div class="stat-bars">' + hpBar + wpBar + sanBar + '</div>' +
                '</div>';
            }).join('');
        }

        async function openStatusPanel() {
            const panel = document.getElementById('charStatusPanel');
            if (!panel) return;
            panel.style.display = 'block';   // 先显示，避免等待加载而显得“没反应”
            try {
                if (await ensureCharDataLoaded()) {
                    refreshCharDisplay();
                    renderStatusPanel();
                }
            } catch (e) {
                console.error('[角色状态] 加载失败:', e);
            }
        }

        function closeStatusPanel() {
            const panel = document.getElementById('charStatusPanel');
            if (panel) panel.style.display = 'none';
        }

        function toggleStatusPanel() {
            const panel = document.getElementById('charStatusPanel');
            if (!panel) return;
            if (panel.style.display && panel.style.display !== 'none') {
                closeStatusPanel();
            } else {
                openStatusPanel();
            }
        }

        function getLogCharacterFiles() {
            const chars = (logData && Array.isArray(logData.characters)) ? logData.characters : [];
            return chars
                .filter(c => c && c.enabled !== false)
                .map(c => (typeof c === 'string' ? c : (c.file || '')))
                .map(f => String(f).trim())
                .filter(Boolean);
        }

        function normalizeCharName(s) {
            return String(s || '')
                .normalize('NFKC')
                .replace(/[・‧⋅∙]/g, '·')
                .replace(/\s+/g, ' ')
                .trim();
        }

        function getLogCharacterEntries() {
            const chars = (logData && Array.isArray(logData.characters)) ? logData.characters : [];
            return chars
                .filter(c => c && c.enabled !== false)
                .map(c => (typeof c === 'string'
                    ? { name: '', file: c }
                    : { name: normalizeCharName(c.name), file: String(c.file || '').trim() }))
                .filter(e => e.file);
        }

        function findCharacterByName(name) {
            const key = normalizeCharName(name);
            if (!key) return null;
            if (charLogNameMap.has(key)) return charLogNameMap.get(key);
            for (const [logName, char] of charLogNameMap) {
                if (logName.startsWith(key) || key.startsWith(logName)
                    || logName.includes(key) || key.includes(logName)) {
                    return char;
                }
            }
            return null;
        }

        function getCurrentVnPosition() {
            const step = (vnSteps && vnSteps[vnIndex]) || null;
            const pos = step ? Number(step.position) : 0;
            return (Number.isFinite(pos) && pos > 0) ? pos : Infinity;
        }

        function applyVariableChanges(maxPosition) {
            const logs = (logData && Array.isArray(logData.logs)) ? logData.logs : [];
            if (!logs.length || !charListData.length) return;
            const statKey = { HP: 'hp', WP: 'wp', SAN: 'san', '崩溃点': 'breakingPoint' };
            const re = /\[\s*([^\]\[]+?)\s*\]\s*(HP|WP|SAN|崩溃点)\s*[:：]\s*(\d+)\s*(?:→|->)\s*(\d+)/gi;
            const limit = (Number.isFinite(maxPosition) && maxPosition >= 0)
                ? Math.min(maxPosition, logs.length)
                : logs.length;
            let matched = 0;
            for (let i = 0; i < limit; i++) {
                const msg = logs[i];
                if (!msg || msg.isChapter) continue;
                const text = String(msg.text || '');
                re.lastIndex = 0;
                let m;
                while ((m = re.exec(text)) !== null) {
                    const name = (m[1] || '').trim();
                    const rawStat = (m[2] || '');
                    const key = statKey[rawStat] || statKey[rawStat.toUpperCase()];
                    const newVal = Number(m[4]);
                    if (!key || !Number.isFinite(newVal)) continue;
                    const char = findCharacterByName(name);
                    if (!char || !char.variable) continue;
                    if (key === 'breakingPoint') {
                        char.variable.breakingPoint = newVal;
                        matched++;
                    } else if (char.variable[key]) {
                        char.variable[key].value = newVal;
                        matched++;
                    }
                }
            }

            // ===== 关系值变化 =====
            const reRel = /\[\s*([^\]]+)\s*\]\s+([^:：]+?)\s*[:：]\s*(\d+)\s*(?:→|->)\s*(\d+)/gi;
            let relMatched = 0;
            for (let i = 0; i < limit; i++) {
                const msg = logs[i];
                if (!msg || msg.isChapter) continue;
                const text = String(msg.text || '');
                reRel.lastIndex = 0;
                let m;
                while ((m = reRel.exec(text)) !== null) {
                    // 跳过 HP/WP/SAN/崩溃点 的格式（那些已经被上一个 regex 匹配过了）
                    if (/^(HP|WP|SAN|崩溃点|适应暴力|适应无力)$/i.test(m[2].trim())) continue;
                    const roleNames = (m[1] || '').split(/[,，、]/).map(s => s.trim()).filter(Boolean);
                    const relName = (m[2] || '').trim();
                    const newVal = Number(m[4]);
                    if (!roleNames.length || !relName || !Number.isFinite(newVal)) continue;
                    roleNames.forEach(rn => {
                        const char = findCharacterByName(rn);
                        if (!char || !Array.isArray(char.relationships)) return;
                        // 在 relationships 里找 name 匹配的
                        const rel = char.relationships.find(r => (r.name || '').trim() === relName);
                        if (rel) {
                            rel.value = newVal;
                            relMatched++;
                        }
                    });
                }
            }
            if (relMatched > 0) {
                console.log('[角色] 关系值变化已应用', relMatched, '处');
            }
            console.log('[角色] 变量变化已应用', matched, '处（扫描到第', limit, '条）；角色映射', charLogNameMap.size, '个；', Array.from(charLogNameMap.keys()));
        }

        function updateCharButton() {
            const btn = document.getElementById('charPanelBtn');
            if (!btn) return;
            const has = getLogCharacterFiles().length > 0;
            btn.style.display = has ? '' : 'none';
        }

        function renderCharList() {
            const el = document.getElementById('charList');
            if (!el) return;
            if (!charListData.length) {
                el.innerHTML = '<div class="char-list-empty">暂无角色数据</div>';
                return;
            }
            el.innerHTML = charListData.map((c, i) =>
                '<div class="char-list-item' + (i === charCurrentIndex ? ' active' : '') + '" onclick="selectChar(' + i + ')">' +
                escapeHtml(c.name || c.code || ('角色 ' + (i + 1))) +
                '</div>'
            ).join('');
        }

        function selectChar(index) {
            charCurrentIndex = index;
            renderCharList();
            renderCharCard(charListData[index]);
        }

        function charSection(title, inner) {
            return inner ? '<div class="char-sec"><div class="char-sec-title">' + escapeHtml(title) + '</div>' + inner + '</div>' : '';
        }

        function renderRadar(attrs) {
            const MAX = 20;
            const values = CHAR_ATTRIBUTES.map(a => {
                const v = Number((attrs[a.key] || {}).value) || 0;
                return Math.min(MAX, Math.max(0, v));
            });
            const cx = 115, cy = 122, r = 74;
            const n = values.length;
            const angles = values.map((_, i) => -Math.PI / 2 + i * 2 * Math.PI / n);
            const poly = (radius) => angles.map((a) =>
                (cx + radius * Math.cos(a)).toFixed(1) + ',' + (cy + radius * Math.sin(a)).toFixed(1)
            ).join(' ');

            let s = '';
            [25, 50, 75, 100].forEach(pct => {
                s += '<polygon points="' + poly(r * pct / 100) + '" fill="none" stroke="rgba(34,197,94,0.15)" stroke-width="1"/>';
            });
            angles.forEach((a) => {
                s += '<line x1="' + cx + '" y1="' + cy + '" x2="' + (cx + r * Math.cos(a)).toFixed(1) + '" y2="' + (cy + r * Math.sin(a)).toFixed(1) + '" stroke="rgba(34,197,94,0.2)" stroke-width="1"/>';
            });
            const valPts = values.map((v, i) => {
                const rr = r * v / MAX;
                const a = angles[i];
                return (cx + rr * Math.cos(a)).toFixed(1) + ',' + (cy + rr * Math.sin(a)).toFixed(1);
            }).join(' ');
            s += '<polygon points="' + valPts + '" fill="rgba(34,197,94,0.18)" stroke="#22c55e" stroke-width="1.5"/>';
            values.forEach((v, i) => {
                const rr = r * v / MAX;
                const a = angles[i];
                const x = cx + rr * Math.cos(a);
                const y = cy + rr * Math.sin(a);
                s += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="2.5" fill="#22c55e"/>';
                const lx = cx + (rr + 13) * Math.cos(a);
                const ly = cy + (rr + 13) * Math.sin(a);
                s += '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" fill="#d5f0e2" font-size="10" text-anchor="middle" dominant-baseline="middle">' + v + '</text>';
            });
            angles.forEach((a, i) => {
                const rr = r + 24;
                const x = (cx + rr * Math.cos(a)).toFixed(1);
                const y = (cy + rr * Math.sin(a)).toFixed(1);
                s += '<text x="' + x + '" y="' + y + '" fill="#8fbfa4" font-size="11" text-anchor="middle">' +
                    '<tspan x="' + x + '" dy="-7">' + escapeHtml(CHAR_ATTRIBUTES[i].name) + '</tspan>' +
                    '<tspan x="' + x + '" dy="13" font-size="9" fill="#5c8a74">' + CHAR_ATTRIBUTES[i].abbr + '</tspan>' +
                '</text>';
            });
            return '<svg class="char-radar" viewBox="0 0 230 245" aria-label="属性雷达图">' + s + '</svg>';
        }

        function renderTimeline(items) {
            if (!items || !items.length) return '';
            let inSegment = false;
            const inner = items.map((it, i, arr) => {
                const type = (it && (it.type === 'start' || it.type === 'end')) ? it.type : 'event';
                const time = (it && it.time) ? String(it.time).trim() : '';
                const event = (it && it.event) ? it.event : '';
                const suffix = '';
                const dotClass = type === 'event' ? 'char-tl-dot' : 'char-tl-dot solid';
                if (type === 'start') inSegment = true;
                const segClass = (inSegment && type !== 'end' && i < arr.length - 1) ? ' seg-strong' : '';
                if (type === 'end') inSegment = false;
                return '<div class="char-tl-item' + segClass + '">' +                    '<div class="char-tl-rail"><span class="' + dotClass + '"></span></div>' +
                    '<div class="char-tl-time-col">' + (time ? '<div class="char-tl-time">' + escapeHtml(time) + escapeHtml(suffix) + '</div>' : '') + '</div>' +
                    (event ? '<div class="char-tl-event">' + nl2p(event) + '</div>' : '') +
                '</div>';
            }).join('');
            return charSection('经历时间线', '<div class="char-timeline">' + inner + '</div>');
        }

        function renderCharCard(c) {
            const el = document.getElementById('charCard');
            if (!el) return;
            if (!c) { el.innerHTML = ''; return; }

            const attrs = c.attributes || {};
            const avatar = c.avatar
                ? '<img src="' + escapeHtml(c.avatar) + '" alt="">'
                : '';
            const fact = (label, val) => (val ? '<div class="char-fact"><span class="lbl">' + escapeHtml(label) + '</span><span>' + escapeHtml(val) + '</span></div>' : '');
            const attrRows = CHAR_ATTRIBUTES.map(a => {
                const d = attrs[a.key] || {};
                return '<div class="char-attr-row">' +
                    '<span class="k">' + escapeHtml(a.name) + '</span>' +
                    '<span class="v">' + escapeHtml(d.value == null ? '' : d.value) + '</span>' +
                    '<span class="note">' + (d.note ? escapeHtml(d.note) : '') + '</span>' +
                '</div>';
            }).join('');
            const attrPanel = '<div class="char-attr-panel">' + attrRows + '</div>';
            const radarSvg = renderRadar(attrs);

            const hero =
                '<div class="char-card-hero">' +
                    '<div class="char-card-avatar' + (c.avatar ? '' : ' empty') + '">' + avatar + '</div>' +
                    '<div class="char-card-identity">' +
                        '<div class="char-card-name">' + escapeHtml(c.name || c.code || 'UNKNOWN') + '</div>' +
                        '<div class="char-card-facts">' +
                            fact('代号', c.code) + fact('性别', c.gender) + fact('年龄', c.age) + fact('部门', c.department) + fact('职业', c.occupation) +
                        '</div>' +
                    '</div>' +
                    radarSvg +
                    attrPanel +
                '</div>';

            // 变化值
            const v = c.variable || {};
            const bpRaw = Number(v.breakingPoint);
            const bp = Number.isFinite(bpRaw) ? bpRaw : NaN;
            let varInner = CHAR_VARIABLE.map(item => {
                const d = v[item.key] || {};
                const cur = Number(d.value) || 0;
                const max = Number(d.max) || 0;
                const pct = max > 0 ? Math.min(100, Math.max(0, cur / max * 100)) : 0;
                const isSan = item.key === 'san';
                const bpPct = (isSan && Number.isFinite(bp) && max > 0) ? Math.min(100, Math.max(0, bp / max * 100)) : NaN;
                const bpMarker = Number.isFinite(bpPct)
? '<div class="char-bp-wrap" style="left:' + bpPct + '%"><div class="char-bp-tri">▲</div><div class="char-bp-label">崩溃点 <span class=\"bp-num\">' + escapeHtml(v.breakingPoint) + '</span></div></div>'
                    : '';
                const bpLine = Number.isFinite(bpPct)
                    ? '<div class="bar-bp-line" style="left:' + bpPct + '%"></div>'
                    : '';
                return '<div class="char-bar' + (isSan ? ' char-bar-san' : '') + '">' +
                    '<div class="bar-label"><span>' + escapeHtml(item.name) + ' ' + item.abbr + '</span><span>' + escapeHtml(d.value == null ? '' : d.value) + ' / ' + escapeHtml(d.max == null ? '' : d.max) + '</span></div>' +
                    '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%"></div>' + bpLine + '</div>' +
                    bpMarker +
                '</div>';
            }).join('');
            if (v.adaptedViolence || v.adaptedHelplessness) {
                varInner += '<div class="char-adapt">' +
                    (v.adaptedViolence ? '<span class="adapt-item">适应暴力</span>' : '') +
                    (v.adaptedHelplessness ? '<span class="adapt-item">适应无力</span>' : '') +
                '</div>';
            }
            const varHtml = '<div class="char-sec">' + varInner + '</div>';

            // 技能（只显示填了值的）
            const skills = c.skills || {};
            const skillInner = CHAR_SKILLS.filter(s => {
                const d = skills[s.key] || {};
                return (d.value != null && d.value !== '') || (d.detail != null && d.detail !== '');
            }).map(s => {
                const d = skills[s.key] || {};
                const detail = (d.detail && d.detail !== '') ? '（' + escapeHtml(d.detail) + '）' : '';
                return '<div class="char-skill-item"><span class="name">' + escapeHtml(s.name) + detail + '</span>' +
                    '<span class="val">' + escapeHtml(d.value == null ? '' : d.value) + '</span></div>';
            }).join('');
            const skillHtml = charSection('技能', '<div class="char-skill-grid">' + skillInner + '</div>');

            // 背景（对象：外貌 / 人生动力 / 精神疾病；背景故事单独）
            const bg = c.background;
            let bgInfoHtml = '';
            let bgStoryHtml = '';
            if (bg && typeof bg === 'object') {
                let inner = '';
                if (bg.appearance) inner += '<div class="char-kv"><span class="k">外貌描述</span><div class="w">' + nl2p(bg.appearance) + '</div></div>';
                if (Array.isArray(bg.motivations) && bg.motivations.length) {
                    inner += '<div class="char-kv"><span class="k">人生动力</span><span class="w">' +
                        bg.motivations.map((m) => {
                            const text = (typeof m === 'string') ? m : (m && m.text) || '';
                            const struck = (typeof m === 'object' && m && m.struck);
                            return '<span class="char-li"' + (struck ? ' style="text-decoration:line-through;opacity:.6;"' : '') + '>' + escapeHtml(text) + '</span>';
                        }).join('') + '</span></div>';
                } else if (bg.motivation) {
                    inner += '<div class="char-kv"><span class="k">人生动力</span><span class="w">' + escapeHtml(bg.motivation) + '</span></div>';
                }
                if (Array.isArray(bg.mentalIllnesses) && bg.mentalIllnesses.length) {
                    inner += '<div class="char-kv"><span class="k">精神疾病</span><span class="w">' +
                        bg.mentalIllnesses.map((m) => '<span class="char-li">' + escapeHtml(m) + '</span>').join('') + '</span></div>';
                }
                bgInfoHtml = inner ? '<div class="char-sec">' + inner + '</div>' : '';
                if (bg.story) bgStoryHtml = charSection('背景故事', '<div class="char-text">' + nl2p(bg.story) + '</div>');
            } else if (typeof c.background === 'string' && c.background) {
                bgInfoHtml = charSection('背景', '<div class="char-text">' + nl2p(c.background) + '</div>');
            }

            // 特训
            const trainHtml = (c.training && c.training.length) ? charSection('特训', c.training.map(t =>
                '<div class="char-kv"><span class="k">' + escapeHtml(t.name) + '</span><span>' + escapeHtml(t.effect) + '</span></div>'
            ).join('')) : '';

            function tableOf(items, cols) {
                if (!items || !items.length) return '';
                const head = '<tr>' + cols.map(col => '<th>' + escapeHtml(col.label) + '</th>').join('') + '</tr>';
                const body = items.map(it =>
                    '<tr>' + cols.map(col => '<td>' + escapeHtml(it[col.key] == null ? '' : it[col.key]) + '</td>').join('') + '</tr>'
                ).join('');
                return '<div class="char-table-wrap"><table class="char-table">' + head + body + '</table></div>';
            }

            const carriedHtml = charSection('携带物品', tableOf(c.carriedItems, [{label:'物品', key:'name'}, {label:'说明', key:'detail'}]));
            const armorHtml = charSection('护甲物品', tableOf(c.armorItems, [{label:'护甲', key:'name'}, {label:'防护', key:'detail'}]));
            const weaponRows = (c.weapons || []).map(w =>
                '<tr><td>' + escapeHtml(w.name || '') + '</td><td>' + escapeHtml(w.skill || '') + '</td><td>' + escapeHtml(w.damage || '') + '</td><td>' + escapeHtml(w.armorPiercing || '') + '</td><td>' + escapeHtml(w.range || '') + '</td></tr>'
            ).join('');
            const weaponHtml = charSection('武器', weaponRows
                ? '<div class="char-table-wrap"><table class="char-table" style="table-layout:fixed;"><colgroup><col style="width:18%"><col style="width:22%"><col style="width:25%"><col style="width:15%"><col style="width:20%"></colgroup><thead><tr><th>武器名</th><th>对应技能</th><th>伤害/致死</th><th>穿甲</th><th>基础射程</th></tr></thead><tbody>' + weaponRows + '</tbody></table></div>'
                : '');
            const chaValue = (attrs.cha || {}).value;
            const relationRows = (c.relationships || []).map(r => {
                const val = r.value == null ? '' : r.value;
                const valStr = String(val).trim();
                const struck = valStr !== '' && Number(valStr) === 0;
                const maxShow = (chaValue != null && chaValue !== '') ? '/' + escapeHtml(chaValue) : '';
                const dg = r.isDG ? '√' : (r.isDG === false ? '×' : '');
                const st = struck ? ' style="text-decoration:line-through;opacity:.6;"' : '';
                return '<tr' + st + '>' +
                    '<td>' + escapeHtml(r.name || '') + '</td>' +
                    '<td>' + nl2p(r.description || '') + '</td>' +
                    '<td>' + (valStr !== '' ? escapeHtml(val) + maxShow : '') + '</td>' +
                    '<td>' + dg + '</td>' +
                '</tr>';
            }).join('');
            const relationHtml = charSection('重要关系', relationRows
                ? '<div class="char-table-wrap"><table class="char-table char-table-relation" style="table-layout:fixed;"><colgroup><col style="width:30%"><col style="width:40%"><col style="width:18%"><col style="width:12%"></colgroup><thead><tr><th>名称</th><th>描述</th><th>关系值</th><th>DG</th></tr></thead><tbody>' + relationRows + '</tbody></table></div>'
                : '');
            const condInner = (c.permanentConditions || []).map((p) =>
                '<span class="char-li char-li-cond">' + escapeHtml((typeof p === 'string' ? p : p.name)) + '</span>'
            ).join('');
            const condHtml = charSection('永久伤残 / 顽疾 / 成瘾', condInner ? '<div>' + condInner + '</div>' : '');
            const timelineHtml = renderTimeline(c.timeline);

            const meleeHtml = (c.meleeBonus != null && c.meleeBonus !== '')
                ? '<div class="char-melee">近战加成 <span class="val">+' + escapeHtml(c.meleeBonus) + '</span></div>'
                : '';

            const col1 = varHtml + skillHtml + armorHtml + meleeHtml + weaponHtml + trainHtml + carriedHtml + timelineHtml;
            const col2 = condHtml + bgInfoHtml + relationHtml + bgStoryHtml;

            el.innerHTML = hero +
                '<div class="char-card-cols">' +
                    '<div class="char-col">' + col1 + '</div>' +
                    '<div class="char-col">' + col2 + '</div>' +
                '</div>';
        }

        // 加载日志数据
        async function loadLogData() {
            try {
                const logFile = getLogFileFromUrl();
                console.log('正在加载日志文件:', logFile);
                
                const response = await fetch(logFile);
                if (!response.ok) {
                    throw new Error(`HTTP错误: ${response.status}`);
                }
                
                logData = await response.json();
                console.log('日志数据加载成功，消息数:', (logData.logs || []).length);
                // 角色档案：换日志时清空缓存，重新加载并重新计算 HP/WP/SAN 变化
                charBaseData = [];
                charListData = [];
                charCurrentIndex = -1;
                charLogNameMap = new Map();
                charLoaded = false;
                charLoadPromise = null;
                initVnTheme();
                applyVnOrnament();
                applyVnDialogBackground();
                updateCharButton();

                // 设置标题
                document.title = logData.title || logData.websiteSettings?.title || '';

                // 从网站设置中获取标题和颜色设置
                const siteTitle = logData.websiteSettings?.title || logData.title || '';
                const titleColors = logData.websiteSettings?.titleColors || [];

                console.log('标题:', siteTitle);
                console.log('标题颜色设置:', titleColors);

                // 生成标题HTML
                let titleHTML = '';
                if (titleColors && titleColors.length > 0) {
                    // 使用设置的颜色渲染每个字
                    const chars = siteTitle.split('');
                    console.log('标题字符:', chars);
                    
                    titleHTML = chars.map((char, index) => {
                        // 获取对应的颜色设置
                        let colorSetting;
                        if (index < titleColors.length) {
                            colorSetting = titleColors[index];
                        } else {
                            // 如果没有对应的设置，使用第一个设置或默认值
                            colorSetting = titleColors[0] || {
                                color: '#ffffff',
                                shadowColor: '#000000',
                                shadowSize: '1px 1px 2px'
                            };
                        }
                        
                        console.log(`字符 "${char}" 的样式设置:`, colorSetting);
                        
                        // 构建样式字符串
                        const styles = [];
                        styles.push(`color: ${colorSetting.color}`);
                        
                        // 如果有阴影设置
                        if (colorSetting.shadowColor && colorSetting.shadowSize && colorSetting.shadowSize !== '') {
                            styles.push(`text-shadow: ${colorSetting.shadowSize} ${colorSetting.shadowColor}`);
                        }
                        
                        // 添加一些基础样式
                        styles.push('transition: all 0.3s');
                        
                        return `<span class="title-character" style="${styles.join('; ')}">${char}</span>`;
                    }).join('');
                    
                    console.log('生成的标题HTML:', titleHTML);
                } else {
                    titleHTML = siteTitle
                        ? `
                            <span class="title-character" style="color: #8b0000;">${siteTitle[0]}</span>
                            <span class="title-character" style="color: white;">${siteTitle.substring(1)}</span>
                        `
                        : '';
                }

                document.getElementById('logTitle').innerHTML = titleHTML;
                
                // 设置右侧悬浮图片
                const rightImageUrl =
                    logData.websiteSettings?.rightFloatingImage ||
                    logData.rightFloatingImage ||
                    '';

                const rightEl = document.getElementById('rightFloatingImage');
                if (rightImageUrl) {
                    rightEl.style.backgroundImage = `url('${rightImageUrl}')`;
                } else {
                    rightEl.style.backgroundImage = 'none';
                }

                document.getElementById('rightFloatingImage').style.backgroundImage = `url('${rightImageUrl}')`;
                
                // 初始化章节数据
                chapters = logData.chapters || [];
                
                // 加载 extend 规则和格式
                if (logData.extendSettings) {
                    extendSettings = logData.extendSettings;
                } else {
                    extendSettings = { ruleSystem: 'coc_houserule' };
                }
                if (logData.extendFormats) {
                    extendFormats = logData.extendFormats;
                }
                
                // 根据章节重新组织日志数据
                organizeLogsByChapters();

                // 先初始化章节图片映射，必须放在渲染当前页之前
                initChapterImages();

                // 隐藏加载状态
                document.getElementById('loadingState').style.display = 'none';
                
                // 显示消息区域和分页
                document.getElementById('logMessages').style.display = 'block';
                updateViewModeUI();
                renderView(true);
                
                // 渲染章节导航
                renderChapterNavigation();
                
                // 渲染筛选选项
                renderFilterOptions();
        
                // 添加背景过渡效果
                addBackgroundTransitions();
        
                // 加载完成后更新图片
                setTimeout(() => {
                    updateChapterImages();
                }, 500);
            } catch (error) {
                console.error('加载日志数据失败:', error);

                const loadingState = document.getElementById('loadingState');
                loadingState.style.display = 'block';
                loadingState.innerHTML = `...原来的错误 HTML...`;
            }

            // 应用网站设置
            setTimeout(() => {
                applyWebsiteSettings();
            }, 100);
        }
        // 应用网站主题设置
        function applyWebsiteSettings() {
            if (!logData || !logData.websiteSettings) {
                console.log('没有网站设置数据');
                return;
            }
            
            const settings = logData.websiteSettings;
            
            console.log('应用网站设置:', settings);
            console.log('标题颜色设置:', settings.titleColors);
            
            // 应用左侧章节导航背景
            const sidebar = document.querySelector('.floating-sidebar');
            if (sidebar) {
                if (settings.leftSidebar) {
                    if (settings.leftSidebar.useImage && settings.leftSidebar.image) {
                        sidebar.style.backgroundImage = `url('${settings.leftSidebar.image}')`;
                        sidebar.style.backgroundColor = 'transparent';
                        console.log('应用左侧导航背景图片');
                    } else if (settings.leftSidebar.color) {
                        sidebar.style.backgroundColor = `rgba(${hexToRgb(settings.leftSidebar.color)}, ${settings.leftSidebar.opacity || 0.6})`;
                        sidebar.style.backgroundImage = 'none';
                        console.log('应用左侧导航背景颜色:', settings.leftSidebar.color);
                    }
                }
            }
            
            // 应用主题颜色
            if (settings.theme) {
                // 应用到控制按钮
                const controlBtns = document.querySelectorAll('.control-btn, .pagination-btn');
                controlBtns.forEach(btn => {
                    if (settings.theme.lightColor) {
                        btn.style.backgroundColor = settings.theme.lightColor;
                    }
                });
                
                // 应用到搜索高亮
                const style = document.createElement('style');
                style.textContent = `
                    .control-btn:hover {
                        background-color: ${settings.theme.darkColor || '#a52a2a'} !important;
                    }
                    .pagination-btn:hover:not(:disabled) {
                        background-color: ${settings.theme.darkColor || '#a52a2a'} !important;
                    }
                    .search-highlight {
                        background-color: ${settings.theme.lightColor || '#8b0000'};
                        border-color: ${settings.theme.darkColor || '#660000'};
                    }
                    .image-toggle-btn {
                        background-color: ${settings.theme.lightColor || '#8b0000'};
                    }
                    .image-toggle-btn:hover {
                        background-color: ${settings.theme.darkColor || '#a52a2a'};
                    }
                `;
                document.head.appendChild(style);
                console.log('应用了主题颜色');
            }
        }
                
        // 根据章节重新组织日志数据
        function organizeLogsByChapters() {
            const logs = logData.logs || [];
            
            if (chapters.length === 0) {
                filteredLogs = logs;
                return;
            }
            
            // 按位置排序
            chapters.sort((a, b) => a.position - b.position);
            
            // 重新构建filteredLogs，确保章节消息正确放置
            filteredLogs = [...logs];
            // 章节消息已经在logs中，我们只需要标记它们的位置
            console.log('章节数量:', chapters.length);
        }
        // 渲染章节导航
        function renderChapterNavigation() {
            const chapterList = document.getElementById('chapterList');
            if (!chapterList) return;

            if (!chapters || chapters.length === 0) {
                chapterList.innerHTML =
                    '<div style="padding: 20px; text-align: center; color: #ccc;">暂无章节信息</div>';
                return;
            }

            const sortedChapters = [...chapters].sort((a, b) => a.position - b.position);

            chapterList.innerHTML = sortedChapters.map((chapter, index) => `
                <div class="chapter-item" onclick="jumpToChapter(${index})">
                    <div style="font-weight: bold; margin-bottom: 2px;">${chapter.name}</div>
                    <div style="font-size: 11px; color: rgba(255,255,255,0.7); margin-top: 1px;">
                        消息 ${chapter.position}
                    </div>
                </div>
            `).join('');
        }
        function updateVnLogDrawerBackground() {
            const drawer = document.getElementById('vnLogDrawer');
            if (!drawer) return;

            const settings = (logData && logData.chapterSettings) || {};

            if (settings.useImage && settings.image) {
                drawer.style.backgroundImage = `url('${settings.image}')`;
                drawer.style.backgroundSize = 'cover';      // 强制自适应裁剪，不拉伸
                drawer.style.backgroundPosition = 'center';
                drawer.style.backgroundRepeat = 'no-repeat';
                drawer.style.backgroundColor = 'transparent';
            } else if (settings.backgroundColor) {
                drawer.style.backgroundImage = 'none';
                drawer.style.backgroundColor = hexToRgba(
                    settings.backgroundColor,
                    settings.backgroundOpacity !== undefined ? settings.backgroundOpacity : 0.9
                );
            } else {
                drawer.style.backgroundImage = 'none';
                drawer.style.backgroundColor = 'rgba(12, 12, 16, 0.92)';
            }
        }
        function openVnLogSearch() {
            const header = document.getElementById('vnLogDrawerHeader');
            const input = document.getElementById('vnLogSearchInput');

            if (header) header.classList.add('searching');

            if (input) {
                setTimeout(() => input.focus(), 30);
            }
        }

        function closeVnLogSearch() {
            const header = document.getElementById('vnLogDrawerHeader');
            const input = document.getElementById('vnLogSearchInput');

            if (header) header.classList.remove('searching');

            if (input) {
                input.value = '';
                input.blur();
                onVnLogSearchInput('');
            }
        }

        // 渲染章节导航
        function toggleVnLogMenu() {
            // 和章节菜单互斥
            const chapterMenu = document.getElementById('vnChapterMenu');
            if (chapterMenu) chapterMenu.classList.remove('show');

            const drawer = document.getElementById('vnLogDrawer');
            if (!drawer) return;

            if (drawer.classList.contains('show')) {
                setVnLogDrawerOpen(false);
                return;
            }

            renderVnLogMenu(true);
            setVnLogDrawerOpen(true);
            updateVnLogDrawerBackground(); 

            const menu = document.getElementById('vnLogMenu');
            if (menu && !menu.dataset.scrollBound) {
                menu.addEventListener('scroll', handleVnLogMenuScroll);
                menu.dataset.scrollBound = '1';
            }
        }

        function setVnLogDrawerOpen(open) {
            const drawer = document.getElementById('vnLogDrawer');
            const menu = document.getElementById('vnLogMenu');
            const overlay = document.getElementById('vnOverlay');

            if (drawer) drawer.classList.toggle('show', open);
            if (menu) menu.classList.toggle('show', open);
            if (overlay) overlay.classList.toggle('vn-log-open', open);
        }
        function refreshVnLogMenuCurrent() {
            if (vnLogSearchKeyword) {
                const menu = document.getElementById('vnLogMenu');
                if (!menu || !menu.classList.contains('show')) return;

                menu.querySelectorAll('.vn-log-item.current')
                    .forEach(el => el.classList.remove('current'));

                const current = menu.querySelector(`[data-step-index="${vnIndex}"]`);
                if (current) current.classList.add('current');

                return;
            }

            const menu = document.getElementById('vnLogMenu');
            if (!menu || !menu.classList.contains('show')) return;

            // 当前句已经不在已渲染的窗口里，重新以它为中心加载
            if (vnIndex < vnLogMenuStart || vnIndex >= vnLogMenuEnd) {
                renderVnLogMenu(true);
                return;
            }

            menu.querySelectorAll('.vn-log-item.current')
                .forEach(el => el.classList.remove('current'));

            const current = menu.querySelector(`[data-step-index="${vnIndex}"]`);
            if (!current) return;

            current.classList.add('current');

            // 如果当前项在可视区外，滚动到中间
            const menuRect = menu.getBoundingClientRect();
            const itemRect = current.getBoundingClientRect();

            if (itemRect.top < menuRect.top || itemRect.bottom > menuRect.bottom) {
                menu.scrollTop +=
                    itemRect.top - menuRect.top
                    - menu.clientHeight / 2
                    + itemRect.height / 2;
            }
        }


        function createVnLogItem(step, index) {
            const el = document.createElement(step.type === 'chapter' ? 'div' : 'button');
            if (step.type !== 'chapter') el.type = 'button';
            el.className = 'vn-log-item';
            el.dataset.stepIndex = index;

            if (step.type === 'chapter') {
                el.classList.add('vn-log-chapter');
                el.textContent = '◆ ' + (step.chapterName || '未命名章节');

                if (index === vnIndex) el.classList.add('current');

                el.addEventListener('click', event => {
                    event.stopPropagation();
                    jumpVnLogStep(index);
                });
                return el;
            }

            if (step.type === 'system') el.classList.add('system');

            const msg = step.msg;
            if (isChatChannelName(msg.channel)) el.classList.add('chat');


            // 角色名
            const speaker = document.createElement('span');
            speaker.className = 'vn-log-speaker';
            speaker.textContent = step.type === 'system'
                ? '旁白'
                : (msg.name || '未知角色');

            const rules = logData.characterRules || {};
            const defaultRule = logData.defaultCharacterRule || {};
            const rule = rules[msg.name] || defaultRule;

            speaker.style.color = step.type === 'system'
                ? 'rgba(255, 255, 255, 0.55)'
                : (msg.color || (rule && rule.nameColor) || 'rgba(255, 255, 255, 0.9)');

            // 气泡
            const bubble = document.createElement('div');
            bubble.className = 'vn-log-bubble';

            if (rule && rule.bubbleColor && typeof hexToRgb === 'function') {
                const opacity = rule.bubbleOpacity !== undefined
                    ? Math.min(rule.bubbleOpacity, 0.35)
                    : 0.22;
                bubble.style.backgroundColor =
                    `rgba(${hexToRgb(rule.bubbleColor)}, ${opacity})`;
            }

            // 正文：不截断，全部显示
            const text = document.createElement('div');
            text.className = 'vn-log-text';
            text.textContent = msg.text || '';
            bubble.appendChild(text);

            // 骰点/扩展结果
            const extendText = getFormattedExtendText(msg) || '';
            if (extendText) {
                const extend = document.createElement('div');
                extend.className = 'vn-log-extend';
                extend.textContent = extendText;
                bubble.appendChild(extend);
            }

            el.appendChild(speaker);
            el.appendChild(bubble);

            if (index === vnIndex) el.classList.add('current');

            el.addEventListener('click', event => {
                event.stopPropagation();
                jumpVnLogStep(index);
            });

            return el;
        }

        function appendVnLogItems(start, end) {
            const menu = document.getElementById('vnLogMenu');
            if (!menu) return;

            const frag = document.createDocumentFragment();
            for (let i = start; i < end; i++) {
                const step = vnSteps[i];
                if (!step) continue;
                frag.appendChild(createVnLogItem(step, i));
            }
            menu.appendChild(frag);
        }

        function prependVnLogItems(start, end) {
            const menu = document.getElementById('vnLogMenu');
            if (!menu) return;

            const prevHeight = menu.scrollHeight;
            const prevTop = menu.scrollTop;

            const frag = document.createDocumentFragment();
            for (let i = start; i < end; i++) {
                const step = vnSteps[i];
                if (!step) continue;
                frag.appendChild(createVnLogItem(step, i));
            }

            menu.insertBefore(frag, menu.firstChild);
            menu.scrollTop = prevTop + (menu.scrollHeight - prevHeight);
        }

        function renderVnLogMenu(reset = true) {
            const menu = document.getElementById('vnLogMenu');
            if (!menu || !reset) return;

            // 默认加载当前位置上下各 50 条
            vnLogMenuStart = Math.max(0, vnIndex - 50);
            vnLogMenuEnd = Math.min(vnSteps.length, vnIndex + 50);
            if (vnLogSearchKeyword) {
                renderVnLogSearchResults();
                return;
            }

            menu.innerHTML = '';
            appendVnLogItems(vnLogMenuStart, vnLogMenuEnd);

            requestAnimationFrame(() => {
                // 内容没撑满就继续往后加载
                if (menu.scrollHeight <= menu.clientHeight + 1) {
                    loadNextVnLogBatch();
                }

                // 滚动到当前项
                const current = menu.querySelector('.vn-log-item.current');
                if (current) {
                    const menuRect = menu.getBoundingClientRect();
                    const itemRect = current.getBoundingClientRect();
                    menu.scrollTop +=
                        itemRect.top - menuRect.top
                        - menu.clientHeight / 2
                        + itemRect.height / 2;
                }
            });
        }

        function handleVnLogMenuScroll() {
            if (vnLogSearchKeyword) return;
            const menu = document.getElementById('vnLogMenu');
            if (!menu || !menu.classList.contains('show')) return;

            // 接近顶部 → 往前加载
            if (menu.scrollTop < 40) {
                loadPreviousVnLogBatch();
            }

            // 接近底部 → 往后加载
            if (menu.scrollTop + menu.clientHeight >= menu.scrollHeight - 60) {
                loadNextVnLogBatch();
            }
        }

        function loadNextVnLogBatch() {
            const menu = document.getElementById('vnLogMenu');
            if (!menu || vnLogMenuEnd >= vnSteps.length) return;

            const newEnd = Math.min(vnSteps.length, vnLogMenuEnd + 50);
            if (newEnd === vnLogMenuEnd) return;

            appendVnLogItems(vnLogMenuEnd, newEnd);
            vnLogMenuEnd = newEnd;

            // 如果加载完还没撑出滚动条，继续补，直到能滚动或到底
            requestAnimationFrame(() => {
                if (menu.scrollHeight <= menu.clientHeight + 1) {
                    loadNextVnLogBatch();
                }
            });
        }

        function loadPreviousVnLogBatch() {
            const menu = document.getElementById('vnLogMenu');
            if (!menu || vnLogMenuStart <= 0) return;

            const newStart = Math.max(0, vnLogMenuStart - 50);
            if (newStart === vnLogMenuStart) return;

            prependVnLogItems(newStart, vnLogMenuStart);
            vnLogMenuStart = newStart;
        }


        function jumpVnLogStep(stepIndex) {
            if (stepIndex < 0 || stepIndex >= vnSteps.length) return;

            vnIndex = stepIndex;
            renderVnStep();
        }

        // 渲染筛选选项
        function renderFilterOptions() {
            if (!logData || !logData.logs) return;
            
            const logs = logData.logs;
            
            // 提取所有频道
            const channels = [...new Set(logs.map(msg => msg.channel).filter(channel => channel))].sort();
            
            // 渲染频道筛选
            document.getElementById('channelFilters').innerHTML = channels.map(channel => `
                <label style="display: block; margin: 4px 0; font-size: 12px;">
                    <input type="checkbox" value="${channel}" 
                        style="margin-right: 6px;">
                    ${channel}
                </label>
            `).join('');
        }
        
        // 更新筛选器
  
        function updateChannelFilter(channel, checked) {
            if (checked) {
                if (!currentFilters.channels.includes(channel)) {
                    currentFilters.channels.push(channel);
                }
            } else {
                currentFilters.channels = currentFilters.channels.filter(c => c !== channel);
            }
        }
        
        // 应用筛选
        function applyFilters() {
            const searchText = document.getElementById('searchInput').value.toLowerCase();
            currentFilters.searchText = searchText;
            
            // 重置频道筛选数组
            currentFilters.channels = [];
            
            // 收集选中的频道
            document.querySelectorAll('#channelFilters input[type="checkbox"]:checked').forEach(checkbox => {
                currentFilters.channels.push(checkbox.value);
            });
            
            let filtered = logData.logs || [];
            
            // 按频道筛选
            if (currentFilters.channels.length > 0) {
                filtered = filtered.filter(msg => 
                    currentFilters.channels.includes(msg.channel)
                );
            }
            
            // 按搜索文本筛选
            if (searchText) {
                filtered = filtered.filter(msg => 
                    (msg.text && msg.text.toLowerCase().includes(searchText)) ||
                    (msg.name && msg.name.toLowerCase().includes(searchText)) ||
                    (msg.extend && JSON.stringify(msg.extend).toLowerCase().includes(searchText)) ||
                    (typeof msg.dice === 'string' && msg.dice.toLowerCase().includes(searchText))
                );
            }
            
            filteredLogs = filtered;
            currentPage = 1;
            renderView(true);
            closeFilterPanel();
            setTimeout(() => {
                updateChapterImages();
            }, 100);
        }      
        // 清除筛选
        function clearFilters(shouldRender = true, keepChatChannels = false) {
            currentFilters = {
                channels: [],
                searchText: ''
            };

            document.getElementById('searchInput').value = '';

            document.querySelectorAll('#channelFilters input[type="checkbox"]').forEach(checkbox => {
                checkbox.checked = false;
            });

            if (!keepChatChannels) {
                const collapseCheckbox = document.getElementById('collapseChatCheckbox');
                if (collapseCheckbox) {
                    collapseCheckbox.checked = false;
                }
                collapseChatChannels = false;

                const hideCheckbox = document.getElementById('hideChatCheckbox');
                if (hideCheckbox) {
                    hideCheckbox.checked = false;
                }
                hideChatChannels = false;
            }

            filteredLogs = logData.logs || [];
            currentPage = 1;
            closeFilterPanel();

            // 只有需要时才立即渲染
            if (shouldRender) {
                renderView(true);

                setTimeout(() => {
                    updateChapterImages();
                }, 100);
            }
        }

        // 根据消息索引（在 filteredLogs 中的位置）查找所属章节
        function findChapterByMessageIndex(index) {
            if (!chapters || chapters.length === 0) return null;
            const sorted = [...chapters].sort((a, b) => a.position - b.position);
            // 找 filteredLogs 中最后一个 isChapter 且索引 <= index 的章节
            let result = null;
            for (let i = index; i >= 0; i--) {
                if (filteredLogs[i] && filteredLogs[i].isChapter) {
                    const name = filteredLogs[i].text.replace('=== ', '').replace(' ===', '');
                    result = sorted.find(c => c.name === name) || null;
                    if (result) break;
                }
            }
            return result || sorted[0] || null;
        } 

        function toggleViewMode() {
            viewMode = viewMode === 'scroll' ? 'paged' : 'scroll';
            updateViewModeUI();
            renderView(true);
        }

        function updateViewModeUI() {
            const btn = document.getElementById('viewModeBtn');
            const pager = document.getElementById('paginationContainer');

            if (viewMode === 'scroll') {
                btn.textContent = '切换分页模式';
                pager.style.display = 'none';
                document.body.style.paddingBottom = '0';
            } else {
                btn.textContent = '切换连续模式';
                pager.style.display = 'flex';
                document.body.style.paddingBottom = '70px';
            }
        }
        
        function renderView(resetScroll = true) {
            if (viewMode === 'paged') {
                renderCurrentPage();
                return;
            }

            if (resetScroll) {
                currentContinuousChapter = 0;
            }

            renderContinuous(resetScroll);
        }

        // 把 filteredLogs 按章节切成一段一段
        function getChapterRanges() {
            const logs = filteredLogs;
            const ranges = [];

            if (!logs.length) return ranges;

            const chapterStarts = [];
            logs.forEach((msg, index) => {
                if (msg.isChapter) chapterStarts.push(index);
            });

            // 没有任何章节，就当作一个整体
            if (chapterStarts.length === 0) {
                ranges.push({ start: 0, end: logs.length - 1, chapterName: '' });
                return ranges;
            }

            // 第一个章节之前的消息
            if (chapterStarts[0] > 0) {
                ranges.push({
                    start: 0,
                    end: chapterStarts[0] - 1,
                    chapterName: ''
                });
            }

            // 每个章节：从章节消息开始，到下一个章节消息之前
            chapterStarts.forEach((start, i) => {
                const end = i + 1 < chapterStarts.length
                    ? chapterStarts[i + 1] - 1
                    : logs.length - 1;

                const text = logs[start].text || '';
                ranges.push({
                    start,
                    end,
                    chapterName: text.replace('=== ', '').replace(' ===', '').trim()
                });
            });

            return ranges;
        }

        // 获取当前连续章节范围
        function getContinuousRange() {
            const ranges = getChapterRanges();
            if (!ranges.length) return null;

            if (currentContinuousChapter < 0) currentContinuousChapter = 0;
            if (currentContinuousChapter >= ranges.length) {
                currentContinuousChapter = ranges.length - 1;
            }

            return ranges[currentContinuousChapter];
        }

        function renderContinuous(reset = true, upToIndex = null) {
            const container = document.getElementById('logMessages');
            const ranges = getChapterRanges();

            if (!ranges.length) {
                container.innerHTML =
                    '<div style="text-align:center;padding:40px;color:#7f8c8d;">没有找到匹配的消息</div>';
                return;
            }

            // 如果目标是某条消息，先找到它属于哪个章节
            if (upToIndex !== null) {
                const targetRange = ranges.findIndex(r =>
                    upToIndex >= r.start && upToIndex <= r.end
                );
                if (targetRange !== -1) {
                    currentContinuousChapter = targetRange;
                }
            }

            const range = getContinuousRange();
            if (!range) return;

            const chapterLength = range.end - range.start + 1;
            currentRenderedChapter = findChapterByMessageIndex(range.start);

            if (reset) {
                scrollLoadedCount = Math.min(pageSize, chapterLength);
            }

            // 跳转到某条消息时，至少加载到那条消息
            if (upToIndex !== null) {
                const wanted = upToIndex - range.start + 1;
                scrollLoadedCount = Math.min(
                    Math.max(pageSize, wanted),
                    chapterLength
                );
            }

            if (scrollLoadedCount > chapterLength) scrollLoadedCount = chapterLength;
            if (scrollLoadedCount <= 0) scrollLoadedCount = Math.min(pageSize, chapterLength);

            const startAbs = range.start;
            const endAbs = range.start + scrollLoadedCount;

            container.innerHTML = renderLogMessages(
                filteredLogs.slice(startAbs, endAbs)
            );

            container.insertAdjacentHTML(
                'beforeend',
                '<div id="scrollSentinel" style="height:1px;"></div>'
            );

            addMessageDoubleClickHandlers();
            updateChapterEndNav();
            setupScrollObserver();
            setTimeout(() => {
                updateChapterImages();
            }, 100);

        }
        // 连续模式追加一块 HTML，并处理跨块的同频道合并
        function appendRenderedChunk(html) {
            const container = document.getElementById('logMessages');
            const sentinel = document.getElementById('scrollSentinel');
            if (!container || !html) return;

            const temp = document.createElement('div');
            temp.innerHTML = html;

            const nodes = Array.from(temp.children);
            if (!nodes.length) return;

            const insertBefore = sentinel || null;
            const prev = insertBefore
                ? insertBefore.previousElementSibling
                : container.lastElementChild;

            // 上一块结尾和新块开头是同一个频道 → 合并成一个组
            if (
                prev &&
                prev.classList.contains('channel-group') &&
                nodes[0].classList.contains('channel-group') &&
                prev.dataset.channel === nodes[0].dataset.channel
            ) {
                const prevMessages = prev.querySelector('.channel-messages');
                const newMessages = nodes[0].querySelector('.channel-messages');

                if (prevMessages && newMessages) {
                    while (newMessages.firstChild) {
                        prevMessages.appendChild(newMessages.firstChild);
                    }
                    nodes.shift(); // 删除新块里重复的频道组外壳
                }
            }

            nodes.forEach(node => {
                if (insertBefore) {
                    insertBefore.parentNode.insertBefore(node, insertBefore);
                } else {
                    container.appendChild(node);
                }
            });
        }

        function loadMoreScroll() {
            const range = getContinuousRange();
            if (!range) return;

            const chapterLength = range.end - range.start + 1;
            if (scrollLoadedCount >= chapterLength) return;

            const startAbs = range.start + scrollLoadedCount;
            const newCount = Math.min(scrollLoadedCount + pageSize, chapterLength);
            const endAbs = range.start + newCount;

            const html = renderLogMessages(
                filteredLogs.slice(startAbs, endAbs)
            );

            // 只插入一次
            appendRenderedChunk(html);

            scrollLoadedCount = newCount;

            // 如果这一批全部被隐藏，继续加载下一批，避免卡住
            if (!html && scrollLoadedCount < chapterLength) {
                setTimeout(loadMoreScroll, 0);
            }

            addMessageDoubleClickHandlers();
            updateChapterEndNav();
        }


        function jumpToContinuousChapter(index) {
            const ranges = getChapterRanges();
            if (index < 0 || index >= ranges.length) return;

            currentContinuousChapter = index;
            scrollLoadedCount = 0;

            renderContinuous(true);

            const container = document.getElementById('logMessages');
            if (container) {
                container.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        }

        function setupScrollObserver() {
            if (scrollObserver) scrollObserver.disconnect();

            const sentinel = document.getElementById('scrollSentinel');
            if (!sentinel) return;

            scrollObserver = new IntersectionObserver(entries => {
                if (entries[0].isIntersecting) {
                    loadMoreScroll();
                }
            }, {
                rootMargin: '300px 0px'
            });

            scrollObserver.observe(sentinel);
        }

        function updateChapterEndNav() {
            const oldNav = document.getElementById('chapterEndNav');
            if (oldNav) oldNav.remove();

            if (viewMode !== 'scroll') return;

            const ranges = getChapterRanges();
            const range = getContinuousRange();
            if (!range) return;

            const chapterLength = range.end - range.start + 1;

            // 当前章节还没加载完，不显示
            if (scrollLoadedCount < chapterLength) return;

            // 只有一个章节/整体时不显示
            if (ranges.length <= 1) return;

            const idx = currentContinuousChapter;
            const prev = idx > 0 ? ranges[idx - 1] : null;
            const next = idx < ranges.length - 1 ? ranges[idx + 1] : null;
            const label = range.chapterName || '本章';

            const navHtml = `
                <div id="chapterEndNav" class="chapter-end-nav">
                    <button class="pagination-btn"
                        onclick="jumpToContinuousChapter(${idx - 1})"
                        ${prev ? '' : 'disabled'}>上一章</button>

                    <span>${label}</span>

                    <button class="pagination-btn"
                        onclick="jumpToContinuousChapter(${idx + 1})"
                        ${next ? '' : 'disabled'}>下一章</button>
                </div>
            `;

            const sentinel = document.getElementById('scrollSentinel');
            if (sentinel) {
                sentinel.insertAdjacentHTML('beforebegin', navHtml);
            }
        }

        // 渲染当前页
        function renderCurrentPage() {
            const pages = computePages();

            // 空数据保护
            if (pages.length === 0) {
                currentRenderedChapter = null;
                document.getElementById('logMessages').innerHTML =
                    '<div style="text-align: center; padding: 40px; color: #7f8c8d;">没有找到匹配的消息</div>';
                updatePaginationInfo();
                return;
            }

            // 页码越界时夹紧（关键：防止 currentPage 超过真实页数导致空白）
            if (currentPage < 1) currentPage = 1;
            if (currentPage > pages.length) currentPage = pages.length;

            const { start, end } = pages[currentPage - 1];
            const pageMessages = filteredLogs.slice(start, end + 1);

            currentRenderedChapter = findChapterByMessageIndex(start);

            const container = document.getElementById('logMessages');
            container.innerHTML = renderLogMessages(pageMessages);

            updatePaginationInfo();
            window.scrollTo({ top: 0, behavior: 'smooth' });

            setTimeout(() => { updateChapterImages(); }, 100);
            addMessageDoubleClickHandlers();
        }

        // 添加双击事件处理函数
        function addMessageDoubleClickHandlers() {
            const messageRows = document.querySelectorAll('.message-row');

            messageRows.forEach(row => {
                if (row.dataset.dblclickBound === '1') return;
                row.dataset.dblclickBound = '1';

                row.addEventListener('dblclick', function() {
                    const messageId = this.getAttribute('data-id');
                    if (messageId) {
                        jumpToMessage(messageId);
                    }
                });
            });
        }

        function jumpToMessage(messageId) {
            const allLogs = logData.logs || [];
            const targetId = String(messageId);

            const messageIndex = allLogs.findIndex(
                msg => String(msg.id) === targetId
            );

            if (messageIndex === -1) {
                alert('未找到该消息，可能消息已被删除或修改');
                return;
            }

            // 先清筛选（只改状态，不渲染），让 filteredLogs 回到完整日志
            clearFilters(false, true);

            if (viewMode === 'scroll') {
                // 用完整日志里的索引定位章节，并加载到目标消息
                renderContinuous(true, messageIndex);
                setTimeout(() => highlightMessage(targetId), 350);
            } else {
                currentPage = calculatePageForMessage(messageIndex);
                renderCurrentPage();
                setTimeout(() => highlightMessage(targetId), 350);
            }
        }


        // 添加高亮函数
        function highlightMessage(messageId) {
            const targetId = String(messageId);
            const targetRow = Array.from(document.querySelectorAll('.message-row'))
                .find(row => row.dataset.id === targetId);

            if (targetRow) {
                targetRow.style.backgroundColor = 'rgba(139, 0, 0, 0.1)';
                targetRow.style.borderLeft = '3px solid #8b0000';
                targetRow.style.transition = 'all 0.3s ease';

                targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });

                setTimeout(() => {
                    targetRow.style.backgroundColor = '';
                    targetRow.style.borderLeft = '';
                }, 5000);
            }
        }

        // 渲染日志消息
        function renderLogMessages(logs) {
            // 隐藏所有闲聊频道时，先过滤掉闲聊消息，再分组
            // 否则闲聊会像“隐形分隔符”把前后同频道拆成两组
            const visibleLogs = hideChatChannels
                ? logs.filter(msg => {
                    if (!msg) return false;
                    const channel = msg.channel || '默认频道';
                    const isChat = chatChannelKeywords.some(keyword =>
                        channel.includes(keyword)
                    );
                    return !isChat;
                })
                : logs;

            if (visibleLogs.length === 0) {
                return '<div style="text-align: center; padding: 40px; color: #7f8c8d;">没有找到匹配的消息</div>';
            }
            
            // 按频道分组
            const groups = [];
            let currentGroup = null;
            
            visibleLogs.forEach((msg, index) => {
                // 章节消息特殊处理
                if (msg.isChapter) {
                    if (currentGroup) {
                        groups.push(currentGroup);
                        currentGroup = null;
                    }
                    
                    groups.push({
                        isChapter: true,
                        chapter: msg
                    });
                    return;
                }
                
                // 频道分组
                const channel = msg.channel || '默认频道';
                
                if (!currentGroup || currentGroup.channel !== channel) {
                    if (currentGroup) groups.push(currentGroup);
                    currentGroup = {
                        channel: channel,
                        messages: [msg]
                    };
                } else {
                    currentGroup.messages.push(msg);
                }
            });
            
            if (currentGroup) groups.push(currentGroup);
            
            // 生成HTML
            let html = '';
            groups.forEach(group => {
                if (group.isChapter) {
                    html += renderChapter(group.chapter);
                } else {
                    html += renderChannelGroup(group);
                }
            });
            
            return html;
        }
        
        // 渲染章节
        function renderChapter(chapter) {
            const chapterStyle = getChapterStyle(chapter);
            const chapterName = chapter.text.replace('=== ', '').replace(' ===', '');
            
            return `
                <div class="chapter-title" style="${chapterStyle}">
                    ${chapterName}
                </div>
            `;
        }
        
        // 渲染频道组
        function renderChannelGroup(group) {
            const channelBackgroundStyle = getChannelBackgroundStyle(group.channel);
            const channelMaskStyle = getChannelMaskStyle(group.channel);
            const channelNameTextStyle = getChannelNameTextStyle(group.channel);

            const isChatChannel = chatChannelKeywords.some(keyword =>
                group.channel.includes(keyword)
            );
            // 隐藏所有闲聊频道：整组不渲染
            if (isChatChannel && hideChatChannels) {
                return '';
            }

            // 每一段连续的频道组用“频道名 + 第一条消息 id”作为唯一 key
            const firstMsg = group.messages[0] || {};
            const groupKey = group.channel + '::' + (firstMsg.id || firstMsg.text || '');
            const safeKey = String(groupKey).replace(/"/g, '&quot;');

            const isCollapsed = isChatChannel && isChannelGroupCollapsed(groupKey);

            // 始终渲染消息，用 CSS 控制显示/隐藏，点击展开时不需要重新渲染
            const messagesHtml = group.messages.map(msg => renderMessage(msg)).join('');

            return `
                <div class="channel-group ${isCollapsed ? 'collapsed' : ''}"
                    data-channel="${String(group.channel).replace(/"/g, '&quot;')}"
                    style="${channelBackgroundStyle}">
                    ${channelMaskStyle ? `<div class="channel-mask" style="${channelMaskStyle}"></div>` : ''}

                    <div class="channel-name ${isChatChannel ? 'chat-channel-name' : ''}"
                        style="${channelNameTextStyle}"
                        ${isChatChannel ? `data-group-key="${safeKey}" data-chat="1" onclick="toggleChannelGroup(this)" title="点击折叠/展开本段闲聊"` : ''}>
                        <span>${group.channel}</span>
                        ${isChatChannel
                            ? `<span class="channel-collapse-label">${isCollapsed ? '[展开]' : '[折叠]'}</span>`
                            : ''}
                    </div>

                    <div class="channel-messages">
                        ${messagesHtml}
                    </div>

                    ${isChatChannel
                        ? `<div class="channel-collapsed-tip" style="display:${isCollapsed ? 'block' : 'none'};">频道内容已折叠，点击频道名展开</div>`
                        : ''}
                </div>
            `;
        }

        // 判断某个频道组当前是否折叠
        function isChannelGroupCollapsed(key) {
            if (collapseChatChannels) {
                // 全局折叠开启时，默认折叠；点开过的加入 expanded
                return !expandedChannelGroups.has(key);
            }
            // 全局折叠关闭时，只有手动点过的才折叠
            return collapsedChannelGroups.has(key);
        }

        // 点击频道名：只折叠/展开当前这一段
        function toggleChannelGroup(el) {
            const key = el.getAttribute('data-group-key');
            if (!key) return;

            if (collapseChatChannels) {
                if (expandedChannelGroups.has(key)) {
                    expandedChannelGroups.delete(key);
                } else {
                    expandedChannelGroups.add(key);
                }
            } else {
                if (collapsedChannelGroups.has(key)) {
                    collapsedChannelGroups.delete(key);
                } else {
                    collapsedChannelGroups.add(key);
                }
            }

            const groupEl = el.closest('.channel-group');
            const messagesEl = groupEl.querySelector('.channel-messages');
            const labelEl = el.querySelector('.channel-collapse-label');
            const tipEl = groupEl.querySelector('.channel-collapsed-tip');

            const collapsed = isChannelGroupCollapsed(key);

            groupEl.classList.toggle('collapsed', collapsed);

            if (messagesEl) {
                messagesEl.style.display = collapsed ? 'none' : '';
            }
            if (labelEl) {
                labelEl.textContent = collapsed ? '[展开]' : '[折叠]';
            }
            if (tipEl) {
                tipEl.style.display = collapsed ? 'block' : 'none';
            }
        }

        // 渲染单条消息
        function renderMessage(msg) {
            // 系统消息特殊处理（保持不变）
            if (msg.name.toLowerCase() === 'system' && !msg.isChapter) {
                const highlightedText = highlightSearchText(msg.text, currentFilters.searchText);
                return `
                    <div class="system-message" style="${getSystemMessageStyle()}">
                        ${logData.systemSettings && logData.systemSettings.prefix ? logData.systemSettings.prefix + ' ' : ''}${highlightedText}
                    </div>
                `;
            }

            // 角色样式
            const nameStyle = getCharacterNameStyle(msg.name);
            const bubbleStyle = getCharacterBubbleStyle(msg.name);
            const avatarHtml = msg.icon ? `<img src="${msg.icon}" class="avatar" alt="${msg.name}" onerror="this.style.display='none'">` : '';

            // ---- 1️⃣ 对话文本 ----
            const highlightedText = highlightSearchText(msg.text, currentFilters.searchText);
            let html = `<div class="message-text">${highlightedText}</div>`;

            // ---- 2️⃣ 消息内嵌图片（如果有） ----
            if (msg.messageImage) {
                html += renderMessageImage(msg.messageImage);
            }

            // ---- 3️⃣ 骰子/扩展结果（如果有） ----
            const hasDice = !!(msg.dice || msg.extend);
            if (hasDice) {
                const diceDisplayText = getFormattedExtendText(msg);
                if (diceDisplayText) {
                    const resultType = getExtendResultType(msg);
                    const extendStyle = getExtendStyle(resultType);
                    const highlightedDice = highlightSearchText(diceDisplayText, currentFilters.searchText);
                    html += `<div class="dice-result" style="${extendStyle}">${highlightedDice}</div>`;

                    // 骰子结果对应的特殊图片（大成功/大失败图标）
                    const extendImage = getExtendImage(resultType);
                    if (extendImage) {
                        html += `<div class="extend-image"><img src="${extendImage}" alt="${resultType}图片"></div>`;
                    }
                }
            }

            // ---- 组装消息行 ----
            return `
                <div class="message-row" data-id="${String(msg.id)}">
                    <div class="avatar-box">
                        ${avatarHtml}
                    </div>
                    <div class="content-box">
                        <div class="character-name-box" style="${nameStyle}">
                            <span class="character-name">${msg.name}</span>
                            ${msg.to ? `<span class="to-name"> > @${msg.to}</span>` : ''}
                        </div>
                        <div class="message-bubble" style="${bubbleStyle}">
                            ${html}
                        </div>
                    </div>
                </div>
            `;
        }

        function escapeHtmlAttribute(value) {
            return String(value || '')
                .replace(/&/g, '&amp;')
                .replace(/"/g, '&quot;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/'/g, '&#39;');
        }

        // 添加高亮函数
        function highlightSearchText(text, searchText) {
            if (!searchText || !text) return text;
            
            const regex = new RegExp(`(${escapeRegExp(searchText)})`, 'gi');
            return text.replace(regex, '<span class="search-highlight">$1</span>');
        }

        // 转义正则表达式特殊字符
        function escapeRegExp(string) {
            return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }

                
        // 渲染消息中的图片
        function renderMessageImage(imageUrl) {
            return `
                <div class="message-image">
                    <img src="${imageUrl}" alt="消息图片" onclick="showImageModal('${imageUrl}')">
                </div>
            `;
        }
        
         
        // ========== 样式获取函数 ==========
        
        // 获取章节样式
        function getChapterStyle(chapter) {
            const settings = logData.chapterSettings || {};
            let style = '';
            
            // 字体设置
            if (settings.fontFamily) {
                style += `font-family: ${settings.fontFamily};`;
            }
            if (settings.color) {
                style += `color: ${settings.color};`;
            }
            if (settings.fontSize) {
                style += `font-size: ${settings.fontSize}px !important;`; // 使用重要标志
            }
            if (settings.bold) {
                style += `font-weight: bold;`;
            }
            if (settings.shadow) {
                style += `text-shadow: 1px 1px 3px rgba(0,0,0,0.5);`;
            }
            
            // 背景设置
            if (settings.useImage && settings.image) {
                const opacity = settings.imageOpacity !== undefined ? settings.imageOpacity : 1.0;
                style += `background-image: url('${settings.image}') !important;`;
                style += `background-size: ${settings.imageSize || 'cover'} !important;`;
                style += `background-position: center !important;`;
                style += `opacity: ${opacity};`;
            } else if (settings.backgroundColor) {
                const opacity = settings.backgroundOpacity || 0.9;
                style += `background-color: ${hexToRgba(settings.backgroundColor, opacity)} !important;`;
            }
            
            return style;
        }

        // 添加hexToRgba辅助函数
        function hexToRgba(hex, opacity) {
            hex = hex.replace('#', '');
            const r = parseInt(hex.substring(0, 2), 16);
            const g = parseInt(hex.substring(2, 4), 16);
            const b = parseInt(hex.substring(4, 6), 16);
            return `rgba(${r}, ${g}, ${b}, ${opacity})`;
        }

        // 获取频道背景样式
        function getChannelBackgroundStyle(channel) {
            const rules = logData.channelRules || {};
            const defaultRule = logData.defaultChannelRule || {};
            const rule = rules[channel] || defaultRule;
            
            let style = '';
            
            if (rule.useImage && rule.image) {
                const opacity = rule.imageOpacity !== undefined ? rule.imageOpacity : 1.0;
                style += `background-image: url(${rule.image});`;
                style += `background-size: ${rule.imageSize || 'cover'};`;
                style += `background-position: center;`;
                style += `background-repeat: ${rule.imageSize === 'repeat' ? 'repeat' : 'no-repeat'};`;
                style += `opacity: ${opacity};`;
            } else if (rule.color) {
                const opacity = rule.opacity !== undefined ? rule.opacity : 0.1;
                style += `background-color: rgba(${hexToRgb(rule.color)}, ${opacity});`;
            }
            
            return style;
        }
        // HEX转RGB
        function hexToRgb(hex) {
            if (!hex) return '0, 0, 0';
            
            hex = hex.replace(/^#/, '');
            if (hex.length === 3) {
                hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
            }
            
            const r = parseInt(hex.substring(0, 2), 16);
            const g = parseInt(hex.substring(2, 4), 16);
            const b = parseInt(hex.substring(4, 6), 16);
            
            return `${r}, ${g}, ${b}`;
        }
              
        // 获取频道遮罩样式
function getChannelMaskStyle(channel) {
    const rules = logData.channelRules || {};
    const defaultRule = logData.defaultChannelRule || {};
    const rule = rules[channel] || defaultRule;
    
    // 调试输出
    console.log(`频道 "${channel}" 的遮罩设置:`, {
        useMask: rule.useMask,
        maskColor: rule.maskColor,
        maskOpacity: rule.maskOpacity,
        hasChannelRules: rules[channel] !== undefined,
        hasDefaultRule: rule === defaultRule
    });
    
    if (rule.useMask) {
        const maskOpacity = rule.maskOpacity !== undefined ? rule.maskOpacity : 0.3;
        const maskColor = rule.maskColor || '#cccccc';
        
        // 使用hexToRgb函数转换颜色
        const rgbColor = hexToRgb(maskColor);
        const style = `background-color: rgba(${rgbColor}, ${maskOpacity});`;
        
        console.log(`频道 "${channel}" 的遮罩样式:`, style);
        return style;
    }
    
    return null;
}
        
        // 获取频道名文字样式
        function getChannelNameTextStyle(channel) {
            const fontSettings = logData.fontSettings || {};
            let style = '';
            
            if (fontSettings.channelName) style += `font-family: ${fontSettings.channelName};`;
            if (fontSettings.channelNameColor) style += `color: ${fontSettings.channelNameColor};`;
            if (fontSettings.channelNameSize) style += `font-size: ${fontSettings.channelNameSize}px;`;
            
            return style;
        }
        
        // 获取角色名样式
        // 修改getCharacterNameStyle函数
        function getCharacterNameStyle(character) {
            const rules = logData.characterRules || {};
            const defaultRule = logData.defaultCharacterRule || {};
            const rule = rules[character] || defaultRule;
            
            let style = '';
            
            const fontSettings = logData.fontSettings || {};
            
            // 添加角色名字体设置
            if (fontSettings.characterName) {
                style += `font-family: ${fontSettings.characterName};`;
            }
            
            // 添加角色名字号设置 - 确保这里正确读取
            if (fontSettings.characterNameSize) {
                style += `font-size: ${fontSettings.characterNameSize}px;`;
            } else {
                // 如果没有设置，使用默认大小
                style += `font-size: 14px;`;
            }
            
            if (rule.nameColor) style += `color: ${rule.nameColor};`;
            
            // 背景
            if (rule.nameUseImage && rule.nameImage) {
                const opacity = rule.nameImageOpacity !== undefined ? rule.nameImageOpacity : 1.0;
                const size = rule.nameImageSize === 'repeat' ? 'auto' : (rule.nameImageSize || 'cover');

                style += `--bg-image: url('${rule.nameImage}');`;
                style += `--bg-size: ${size};`;
                style += `--bg-position: center;`;
                style += `--bg-repeat: ${rule.nameImageSize === 'repeat' ? 'repeat' : 'no-repeat'};`;
                style += `--bg-opacity: ${opacity};`;
            } else if (rule.nameBackground) {
                const opacity = rule.nameOpacity !== undefined ? rule.nameOpacity : 0.85;
                style += `background-color: rgba(${hexToRgb(rule.nameBackground)}, ${opacity});`;
            }
            
            return style;
        }
        function applyVnDialogBubbleStyle(characterName) {
            const dialog = document.getElementById('vnDialog');
            if (!dialog) return;

            const rules = logData.characterRules || {};
            const defaultRule = logData.defaultCharacterRule || {};
            const rule = characterName ? (rules[characterName] || defaultRule) : null;

            if (rule && rule.bubbleColor) {
                dialog.style.setProperty(
                    '--vn-dialog-bg-color',
                    `rgba(${hexToRgb(rule.bubbleColor)}, 0.9)`
                );
            } else {
                dialog.style.setProperty(
                    '--vn-dialog-bg-color',
                    'rgba(10, 10, 15, 0.9)'
                );
            }
        }


        // 获取角色气泡样式
        function getCharacterBubbleStyle(character) {
            const rules = logData.characterRules || {};
            const defaultRule = logData.defaultCharacterRule || {};
            const rule = rules[character] || defaultRule;
            
            let style = '';
            
            const fontSettings = logData.fontSettings || {};
            if (fontSettings.dialogText) style += `font-family: ${fontSettings.dialogText};`;
            if (fontSettings.dialogTextColor) style += `color: ${fontSettings.dialogTextColor};`;
            if (fontSettings.dialogTextSize) style += `font-size: ${fontSettings.dialogTextSize}px;`;
            
            // 背景
            if (rule.bubbleUseImage && rule.bubbleImage) {
                const opacity = rule.bubbleImageOpacity !== undefined ? rule.bubbleImageOpacity : 1.0;
                style += `background-image: url(${rule.bubbleImage});`;
                style += `background-size: ${rule.bubbleImageSize || 'cover'};`;
                style += `background-position: center;`;
                style += `background-repeat: ${rule.bubbleImageSize === 'repeat' ? 'repeat' : 'no-repeat'};`;
                style += `opacity: ${opacity};`;
            } else if (rule.bubbleColor) {
                const opacity = rule.bubbleOpacity !== undefined ? rule.bubbleOpacity : 0.85;
                style += `background-color: rgba(${hexToRgb(rule.bubbleColor)}, ${opacity});`;
            } else {
                style += `background-color: rgba(255, 255, 255, 0.95);`;
            }
            
            return style;
        }
        
        // 获取系统消息样式
        function getSystemMessageStyle() {
            const settings = logData.systemSettings || {};
            let style = '';
            
            if (settings.fontFamily) style += `font-family: ${settings.fontFamily};`;
            if (settings.color) style += `color: ${settings.color};`;
            if (settings.fontSize) style += `font-size: ${settings.fontSize}px;`;
            if (settings.italic) style += `font-style: italic;`;
            if (settings.bold) style += `font-weight: bold;`;
            if (settings.underline) style += `text-decoration: underline;`;
            
            return style;
        }
        // 添加繁简转换函数
        function traditionalToSimple(text) {
            if (!text) return text;
            
            // 简繁转换表（仅处理需要的词汇）
            const mapping = {
                '極限': '极限',
                '成功': '成功',
                '失敗': '失败',
                '大成功': '大成功',
                '大失败': '大失败'
            };
            
            let result = text;
            // 替换词汇
            for (const [traditional, simple] of Object.entries(mapping)) {
                result = result.replace(new RegExp(traditional, 'g'), simple);
            }
            
            return result;
        }
        // 处理骰点文本：简化「獎勵・懲罰骰」，并移除 [0] 部分（当数字为0时）
        function formatDiceTextForDisplay(text) {
            if (!text) return text;
            
            // 先繁转简
            let result = traditionalToSimple(text);
            
            // 匹配「獎勵・懲罰骰[数字]」或「奖励惩罚骰[数字]」
            // 注意：可能已经是简体，所以用 /獎勵・懲罰骰|奖励惩罚骰/ 匹配
            const regex = /(獎勵・懲罰骰|奖励惩罚骰)\[(\d+)\]/g;
            
            result = result.replace(regex, (match, prefix, number) => {
                if (number === '0') {
                    return ''; // 数字为0，删除整段
                } else {
                    return `奖励惩罚骰[${number}]`; // 非0，替换为简体
                }
            });
            
            // 清理多余的空格（如果删除后出现双空格，可整理）
            result = result.replace(/\s{2,}/g, ' ').trim();
            
            return result;
        }
        // 格式化扩展内容
        // 重新实现formatExtendContent函数
        function formatExtendContent(msg) {
            // 优先使用extend字段
            if (msg.extend) {
                if (typeof msg.extend === 'string') {
                    try {
                        // 尝试解析JSON字符串
                        const parsed = JSON.parse(msg.extend);
                        if (parsed && parsed.roll && parsed.roll.result) {
                            return parsed.roll.result;
                        }
                        return msg.extend;
                    } catch (e) {
                        // 如果不是JSON，直接返回字符串
                        return msg.extend;
                    }
                } else if (typeof msg.extend === 'object') {
                    // 如果是对象，提取roll.result
                    if (msg.extend.roll && msg.extend.roll.result) {
                        return msg.extend.roll.result;
                    }
                    // 尝试转换为字符串
                    try {
                        return JSON.stringify(msg.extend);
                    } catch (e) {
                        return String(msg.extend);
                    }
                }
            }
            // 如果没有extend，使用dice字段
            return msg.dice || '';
        }     

        // 获取扩展结果类型
        // 新增辅助函数：解析骰子文本
        function parseDiceText(text) {
            let simple = traditionalToSimple(text);
            let match = simple.match(/(\d+)\s*[＞>]\s*(.+)/);
            if (!match) return null;
            let number = parseInt(match[1]);
            let resultText = match[2].trim();
            let isSuccess = resultText.includes('成功') && !resultText.includes('失败');
            let isFailure = resultText.includes('失败');
            return { number, resultText, isSuccess, isFailure };
        }

        // 核心判定函数
        function determineResultTypeWithRule(msg, ruleSystem) {
            const originalText = formatExtendContent(msg);
            if (!originalText) return 'normal';
            
            let simpleText = traditionalToSimple(originalText);
            // 如果原文已经明确是大成功或大失败
            if (simpleText.includes('大失败')) return 'criticalFailure';
            if (simpleText.includes('大成功')) return 'criticalSuccess';
            
            let parsed = parseDiceText(originalText);
            if (!parsed) return 'normal';
            
            const { number, isSuccess, isFailure } = parsed;
            
            if (ruleSystem === 'coc') {
                // COC 原样：不创造额外的大成功/大失败
                return isSuccess ? 'success' : (isFailure ? 'failure' : 'normal');
            }
            else if (ruleSystem === 'coc_houserule') {
                // COC房规
                if (isFailure && number >= 96) return 'criticalFailure';
                if (isSuccess && number <= 5) return 'criticalSuccess';
                return isSuccess ? 'success' : (isFailure ? 'failure' : 'normal');
            }
            else if (ruleSystem === 'dg') {
                // 辅助函数：判断是否为两位相同（11,22,...,99,100）
                const isDoubleNumber = (n) => {
                    if (n === 100) return true;      // 100 视为 00，两位相同
                    if (n < 10) return false;        // 1-9 不是两位数，但1已经单独处理
                    const tens = Math.floor(n / 10);
                    const units = n % 10;
                    return tens === units;
                };
                
                if (isSuccess) {
                    if (number === 1 || isDoubleNumber(number)) return 'criticalSuccess';
                    else return 'success';
                }
                if (isFailure) {
                    if (isDoubleNumber(number)) return 'criticalFailure';
                    else return 'failure';
                }
                return 'normal';
            }
            return 'normal';
        }

        // 新的 getExtendResultType
        function getExtendResultType(msg) {
            return determineResultTypeWithRule(msg, extendSettings.ruleSystem);
        }

        // 新的 getFormattedExtendText
        function getFormattedExtendText(msg) {
            const extendText = formatExtendContent(msg);
            if (!extendText) return '';
            
            const resultType = getExtendResultType(msg);
            let text = traditionalToSimple(extendText);
            
            // 处理「獎勵・懲罰骰」和 [0] 隐藏
            text = formatDiceTextForDisplay(text);
            
            // 根据规则调整成功/失败描述（大成功/大失败）
            if (resultType === 'criticalSuccess') {
                text = text.replace(/(\d+\s*[＞>]\s*)(.+)/, (match, prefix, suffix) => {
                    if (suffix.includes('成功')) return prefix + '大成功';
                    return match;
                });
            }
            else if (resultType === 'criticalFailure') {
                text = text.replace(/(\d+\s*[＞>]\s*)(.+)/, (match, prefix, suffix) => {
                    if (suffix.includes('失败')) return prefix + '大失败';
                    return match;
                });
            }
            // DG规则下统一“成功”/“失败”
            else if (extendSettings.ruleSystem === 'dg') {
                if (resultType === 'success') {
                    text = text.replace(/(\d+\s*[＞>]\s*).+成功/, '$1成功');
                } else if (resultType === 'failure') {
                    text = text.replace(/(\d+\s*[＞>]\s*).+失败/, '$1失败');
                }
            }
            
            return text;
        }

        // 获取扩展内容样式
        function getExtendStyle(resultType) {
            const format = (extendFormats && extendFormats[resultType]) ? extendFormats[resultType] : {};
            let style = '';
            
            // 基础extend设置
            const fontSettings = logData.fontSettings || {};
            if (fontSettings.extendText) style += `font-family: ${fontSettings.extendText};`;
            if (fontSettings.extendTextColor) style += `color: ${fontSettings.extendTextColor};`;
            if (fontSettings.extendTextSize) style += `font-size: ${fontSettings.extendTextSize}px;`;
            
            // 特殊格式（使用编辑器设置的格式）
            if (format.color) style += `color: ${format.color};`;
            if (format.fontFamily) style += `font-family: ${format.fontFamily};`;
            if (format.fontSize) style += `font-size: ${format.fontSize}px;`;
            if (format.bold) style += `font-weight: bold;`;
            
            console.log(`extend样式 (${resultType}):`, style);
            return style;
        }
        
        // 获取扩展图片
        function getExtendImage(resultType) {
            const format = (extendFormats && extendFormats[resultType]) ? extendFormats[resultType] : {};
            return format.image || null;
        }
        

        // ========== 分页功能 ==========
        function updatePaginationInfo() {
            const pages = computePages();
            const totalPages = Math.max(1, pages.length);

            // 夹紧 currentPage
            if (currentPage > totalPages) currentPage = totalPages;
            if (currentPage < 1) currentPage = 1;

            document.getElementById('currentPage').textContent = currentPage;
            document.getElementById('totalPages').textContent = totalPages;

            document.getElementById('prevPageBtn').disabled = currentPage === 1;
            document.getElementById('nextPageBtn').disabled = currentPage === totalPages;
            document.getElementById('jumpInput').value = currentPage;
            document.getElementById('jumpInput').max = totalPages;
        }
        function prevPage() {
            if (currentPage > 1) {
                currentPage--;
                renderCurrentPage();
            }
        }
        
        function nextPage() {
            const totalPages = parseInt(document.getElementById('totalPages').textContent);
            if (currentPage < totalPages) {
                currentPage++;
                renderView(false);
            }
        }
        
        function jumpToPage() {
            const input = document.getElementById('jumpInput');
            let page = parseInt(input.value);
            const totalPages = parseInt(document.getElementById('totalPages').textContent);
            
            if (isNaN(page) || page < 1) page = 1;
            if (page > totalPages) page = totalPages;
            
            currentPage = page;
            input.value = page;
            renderCurrentPage();
        }
        // 章节跳转
        function jumpToChapter(chapterIndex) {
            const chapter = chapters[chapterIndex];
            if (!chapter) return;

            clearFilters(false, true); 

            setTimeout(() => {
                if (viewMode === 'scroll') {
                    const ranges = getChapterRanges();
                    const rangeIndex = ranges.findIndex(
                        r => r.chapterName === chapter.name
                    );

                    if (rangeIndex !== -1) {
                        jumpToContinuousChapter(rangeIndex);
                    }
                } else {
                    const chapterMsgIndex = filteredLogs.findIndex(msg => {
                        if (!msg.isChapter) return false;
                        const name = (msg.text || '')
                            .replace('=== ', '')
                            .replace(' ===', '')
                            .trim();
                        return name === chapter.name;
                    });

                    if (chapterMsgIndex !== -1) {
                        currentPage = calculatePageForMessage(chapterMsgIndex);
                        renderCurrentPage();
                    }
                }
            }, 100);
        }

        // ========== UI控制函数 ==========
        function toggleChapterSidebar() {
            const sidebar = document.getElementById('chapterSidebar');
            const isMobile = window.innerWidth <= 768;
            
            if (isMobile) {
                // 手机端：直接切换 show 类
                sidebar.classList.toggle('show');
            } else {
                // 桌面端：切换显示/隐藏状态
                if (sidebar.style.display === 'none' || sidebar.style.display === '') {
                    // 显示侧边栏
                    sidebar.style.display = 'block';
                    // 确保有 show 类（用于移动端）
                    sidebar.classList.add('show');
                } else {
                    // 隐藏侧边栏
                    sidebar.style.display = 'none';
                    sidebar.classList.remove('show');
                }
            }
            
            if (document.getElementById('filterPanel').classList.contains('show')) {
                closeFilterPanel();
            }
        }
                    
        function toggleFilterPanel() {
            document.getElementById('filterPanel').classList.toggle('show');
        }
        
        function closeFilterPanel() {
            document.getElementById('filterPanel').classList.remove('show');
        }
        
        // 图片预览模态框
        function showImageModal(imageUrl) {
            const modal = document.createElement('div');
            modal.style.cssText = `
                position: fixed;
                top: 0;
                left: 0;
                right: 0;
                bottom: 0;
                background: rgba(0,0,0,0.9);
                display: flex;
                align-items: center;
                justify-content: center;
                z-index: 2000;
                cursor: pointer;
            `;
            
            modal.innerHTML = `
                <div style="position: relative; max-width: 90%; max-height: 90%;">
                    <img src="${imageUrl}" style="max-width: 100%; max-height: 100%; border-radius: 8px;">
                    <button onclick="this.parentElement.parentElement.remove()" 
                            style="position: absolute; top: -40px; right: 0; background: none; border: none; color: white; font-size: 24px; cursor: pointer;">
                        ✕
                    </button>
                </div>
            `;
            
            modal.onclick = function(e) {
                if (e.target === modal) {
                    document.body.removeChild(modal);
                }
            };
            
            document.body.appendChild(modal);
        }
        // 搜索框输入时显示清除按钮
        document.getElementById('searchInput').addEventListener('input', function() {
            const clearBtn = document.querySelector('.clear-search-btn');
            clearBtn.style.display = this.value ? 'block' : 'none';
        });
        function clearSearch() {
            document.getElementById('searchInput').value = '';
            document.querySelector('.clear-search-btn').style.display = 'none';
            clearFilters(); // 使用已有的清除筛选函数
        }
        // 搜索框回车事件
        document.getElementById('searchInput').addEventListener('keyup', function(event) {
            if (event.key === 'Enter') {
                applyFilters();
            }
        });
        
        // 点击外部关闭面板
        document.addEventListener('click', function(event) {
            const chapterSidebar = document.getElementById('chapterSidebar');
            const filterPanel = document.getElementById('filterPanel');
            const chapterBtn = document.querySelector('[onclick="toggleChapterSidebar()"]');
            const filterBtn = document.querySelector('[onclick="toggleFilterPanel()"]');
            
            if (!filterPanel.contains(event.target) && !filterBtn.contains(event.target)) {
                closeFilterPanel();
            }
        });

        // ===== 全屏状态变化：更新“全屏 / 退出全屏”按钮文字 =====
        function updateVnFullscreenButton() {
            const btn = document.getElementById('vnFullscreenBtn');
            if (!btn) return;

            const isFullscreen = !!(
                document.fullscreenElement ||
                document.webkitFullscreenElement
            );

            btn.textContent = isFullscreen ? '退出全屏' : '全屏';
        }

        document.addEventListener('fullscreenchange', updateVnFullscreenButton);
        document.addEventListener('webkitfullscreenchange', updateVnFullscreenButton);
        // 对话列表搜索框：空的时候失焦自动收起
        const vnLogSearchInput = document.getElementById('vnLogSearchInput');
        if (vnLogSearchInput) {
            vnLogSearchInput.addEventListener('blur', function() {
                if (!this.value.trim()) {
                    const header = document.getElementById('vnLogDrawerHeader');
                    if (header) {
                        header.classList.remove('searching');
                    }
                }
            });
        }
        // 初始化加载
        window.addEventListener('DOMContentLoaded', loadLogData);


