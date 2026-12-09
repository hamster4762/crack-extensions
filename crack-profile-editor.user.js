// ==UserScript==
// @name         크랙 대화 프로필 편집기
// @namespace    https://crack.wrtn.ai/
// @version      2.0.2
// @description  대화 프로필을 2패널에서 추가, 수정, 삭제하고 현재 대화에 적용합니다. (version 관리방식: 크랙UI변경.기능추가및수정.핫픽스)
// @match        https://crack.wrtn.ai/*
// @updateURL    https://github.com/hamster4762/crack-extensions/raw/refs/heads/main/crack-profile-editor.user.js
// @downloadURL  https://github.com/hamster4762/crack-extensions/raw/refs/heads/main/crack-profile-editor.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';

  const API_GATEWAY = 'https://crack-api.wrtn.ai';
  const PROFILE_API_BASE = `${API_GATEWAY}/crack-api`;
  const CHAT_API_BASE = `${API_GATEWAY}/crack-gen`;
  const DIALOG_TITLE = '대화 프로필';
  const REQUEST_TIMEOUT_MS = 15_000;
  const DEFAULT_SORT_MODE = 'updated-desc';
  const MAX_CHAT_PROFILES = 100;
  const CHAT_PAGE_SIZE = 40; // 서버 허용 최대값
  const SYNC_CONCURRENCY = 16; // 폴더 갱신 시 동시 요청 수
  const TAG_MAX_LENGTH = 10;
  const DIALOG_MAX_WIDTH_REM = 68;
  const MOBILE_DIALOG_MARGIN_REM = 0.75;
  const STORAGE_KEY = 'cp-editor';
  const STORAGE_VERSION = 1;
  const NATIVE_WAIT_MS = 2_000; // 작품 상세에서 사이트 목록이 그려지기를 기다리는 최대 시간

  const SELECTORS = {
    nativeSearch: 'input[aria-label="대화 프로필 검색"]',
  };

  const ICONS = {
    folder: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    filter: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 5h16l-6 7v6l-4 2v-8z"/></svg>',
    sort: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 6h12M4 12h8M4 18h4M18 10v10m-3-3 3 3 3-3"/></svg>',
    sidebar: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>',
    sync: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.6-4.5L4 8m0-4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16m0 4v-4h-4"/></svg>',
    collapse: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m7 15 5-5 5 5M7 9l5-5 5 5"/></svg>',
    expand: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m7 9 5 5 5-5M7 15l5 5 5-5"/></svg>',
    chevron: '<svg class="cp-folder-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
    folderSmall: '<svg class="cp-folder-icon" width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    search: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
    grid: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/></svg>',
    list: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>',
    pencil: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
    person: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0z"/></svg>',
  };

  // ── UI 스타일: 편집기와 해당 팝업에만 적용 ──
  const STYLE = `
    div[role="dialog"]:has(#cp-editor) {
      --cp-bg: #ffffff;
      --cp-sidebar-bg: #f7f7f8;
      --cp-folder-icon: #c28a1e;
      --cp-hover: #ebebee;
      --cp-selected: #dde8fc;
      --cp-input-bg: #ffffff;
      --cp-border: #d9d9de;
      --cp-text: #1f2937;
      --cp-muted: #6b7280;
      --cp-neutral-button: #e5e7eb;
      --cp-neutral-button-hover: #d1d5db;
      --cp-accent: #2563eb;
      --cp-accent-hover: #1d4ed8;
      --cp-accent-ring: #2563eb55;
      --cp-danger: #dc2626;
      --cp-chip-bg-s: 70%;
      --cp-chip-bg-l: 91%;
      --cp-chip-text-l: 30%;
      animation: none !important;
      transition: none !important;
      /* 모바일과 데스크톱을 같은 좌표계로 배치한다.
         측정값은 키보드를 제외한 실제 표시 영역이며 사이트 레이어는 건드리지 않는다. */
      box-sizing: border-box;
      position: fixed !important;
      top: var(--cp-dialog-top, 0px) !important;
      left: var(--cp-dialog-left, 0px) !important;
      right: auto !important;
      bottom: auto !important;
      transform: none !important;
      translate: none !important;
      margin: 0 !important;
      width: var(--cp-dialog-width, 100vw) !important;
      height: var(--cp-dialog-height, 100dvh) !important;
      min-width: 0 !important;
      min-height: 0 !important;
      max-width: none !important;
      max-height: none !important;
      display: flex !important;
      flex-direction: column !important;
      overflow: hidden;
      background: var(--cp-bg) !important;
      color: var(--cp-text) !important;
    }

    body[data-theme="dark"] div[role="dialog"]:has(#cp-editor) {
      --cp-bg: #242321;
      --cp-sidebar-bg: #1d1c1b;
      --cp-folder-icon: #d4a54a;
      --cp-hover: #2f2e2c;
      --cp-selected: #263a5c;
      --cp-input-bg: #141413;
      --cp-border: #3a3936;
      --cp-text: #f0efeb;
      --cp-muted: #9ca3af;
      --cp-neutral-button: #2e2d2b;
      --cp-neutral-button-hover: #42413d;
      --cp-accent: #3b82f6;
      --cp-accent-hover: #2563eb;
      --cp-accent-ring: #3b82f655;
      --cp-danger: #b91c1c;
      --cp-chip-bg-s: 30%;
      --cp-chip-bg-l: 24%;
      --cp-chip-text-l: 82%;
    }

    /* 작품 상세 팝업은 헤더·목록이 고정 높이 래퍼 안에 있어, 편집기를 둔 래퍼가 팝업 높이를 채우게 한다. */
    div[role="dialog"]:has(#cp-editor) > :has(> #cp-editor) {
      display: flex !important;
      flex: 1 1 0 !important;
      flex-direction: column !important;
      height: auto !important;
      min-height: 0 !important;
    }

    /* 프로필 팝업 헤더(제목의 부모, PC·모바일 구조가 달라 스크립트가 cp-header로 지정):
       제목·닫기 버튼 크기와 여백을 줄여 한 줄 높이로 만든다. */
    div[role="dialog"]:has(#cp-editor) .cp-header {
      gap: 0.5rem !important;
      min-height: 0 !important;
      height: auto !important;
      margin: 0 !important;
      padding: 0.25rem 0.375rem 0.25rem 0.875rem !important;
    }

    /* 작품 상세: 제목·설명 칸이 남는 폭을 모두 차지해 상태 문구를 밀어내므로 제목 폭만 쓰고 설명은 숨긴다.
       닫기 버튼 칸의 위치 보정도 풀어 한 줄 가운데에 맞춘다. */
    div[role="dialog"]:has(#cp-editor) .cp-header {
      align-items: center !important;
    }

    div[role="dialog"]:has(#cp-editor) .cp-header > :has(> h2) {
      flex: 0 0 auto !important;
    }

    div[role="dialog"]:has(#cp-editor) .cp-header > :has(> h2) > p {
      display: none !important;
    }

    div[role="dialog"]:has(#cp-editor) .cp-header > :has(> button[aria-label="닫기"]) {
      align-self: center !important;
      margin: 0 !important;
    }

    div[role="dialog"]:has(#cp-editor) .cp-header > h2 {
      flex-shrink: 0;
      margin: 0 !important;
      font-size: 1rem !important;
      font-weight: 700 !important;
    }

    div[role="dialog"]:has(#cp-editor) .cp-header > button[aria-label="닫기"] {
      flex: 0 0 2rem;
      width: 2rem !important;
      height: 2rem !important;
      min-width: 0 !important;
      padding: 0.375rem !important;
    }

    div[role="dialog"]:has(#cp-editor) .cp-header > button[aria-label="닫기"] svg {
      width: 100%;
      height: 100%;
    }

    div[role="dialog"]:has(#cp-editor) .cp-status {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      color: var(--cp-muted);
      font-size: 0.75rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    div[role="dialog"]:has(#cp-editor) .cp-header-button,
    #cp-editor .cp-icon {
      display: grid;
      place-items: center;
      position: relative;
      flex: 0 0 2rem;
      width: 2rem;
      height: 2rem;
      padding: 0;
      border: 0;
      border-radius: 0.375rem;
      background: transparent;
      color: var(--cp-muted);
      cursor: pointer;
    }

    div[role="dialog"]:has(#cp-editor) .cp-header-button:hover:not(:disabled),
    #cp-editor .cp-icon:hover:not(:disabled) {
      background: var(--cp-hover);
      color: var(--cp-text);
    }

    div[role="dialog"]:has(#cp-editor) .cp-header-button[aria-pressed="true"] {
      color: var(--cp-accent);
    }

    div[role="dialog"]:has(#cp-editor) .cp-header-button:disabled {
      opacity: 0.4;
      cursor: not-allowed;
    }

    #cp-editor.is-sidebar-hidden .cp-sidebar { display: none; }

    #cp-editor {
      position: relative;
      display: flex;
      flex: 1 1 0;
      width: 100%;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
      border-top: 1px solid var(--cp-border);
      color: var(--cp-text);
    }

    #cp-editor * {
      box-sizing: border-box;
      animation: none !important;
      transition: none !important;
      scroll-behavior: auto !important;
    }

    #cp-editor button { font: inherit; }

    /* ── 왼쪽 목록 ── */
    #cp-editor .cp-sidebar {
      display: flex;
      flex: 0 0 19rem;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      border-right: 1px solid var(--cp-border);
      background: var(--cp-sidebar-bg);
    }

    #cp-editor .cp-toolbar {
      display: flex;
      align-items: center;
      position: relative;
      flex-shrink: 0;
      gap: 0.125rem;
      padding: 0.375rem;
      border-bottom: 1px solid var(--cp-border);
    }

    /* 검색칸은 자리만 차지하고 입력창은 그 위에 겹쳐 둔다. 모바일에서 포커스 시 옆으로 넓어져도 다른 버튼이 밀리지 않는다. */
    #cp-editor .cp-search-slot {
      position: relative;
      flex: 1;
      min-width: 0;
      height: 2rem;
      margin-right: 0.25rem;
    }

    #cp-editor .cp-search {
      position: absolute;
      top: 0;
      left: 0;
      z-index: 2;
      width: 100%;
      height: 100%;
      padding: 0 0.5rem;
      font-size: 0.8125rem;
    }

    /* 검색 아이콘은 모바일에서만 보이며 누르면 입력창을 펼친다. */
    #cp-editor .cp-search-toggle { display: none; }

    #cp-editor .cp-icon[aria-pressed="true"],
    #cp-editor .cp-icon[aria-expanded="true"] {
      background: var(--cp-hover);
      color: var(--cp-accent);
    }

    #cp-editor .cp-filter-count {
      position: absolute;
      top: 0.0625rem;
      right: 0.0625rem;
      min-width: 0.875rem;
      padding: 0 0.1875rem;
      border-radius: 999px;
      background: var(--cp-accent);
      color: #fff;
      font-size: 0.5625rem;
      line-height: 0.875rem;
    }

    #cp-editor .cp-popover {
      position: absolute;
      top: calc(100% + 0.25rem);
      left: 0.375rem;
      z-index: 1;
      width: min(15rem, calc(var(--cp-dialog-width, 100vw) - 0.75rem));
      max-height: min(20rem, calc(var(--cp-dialog-height, 100dvh) * 0.6));
      overflow: auto;
      padding: 0.25rem;
      border: 1px solid var(--cp-border);
      border-radius: 0.5rem;
      background: var(--cp-bg);
      box-shadow: 0 0.25rem 0.75rem #0003;
      font-size: 0.8125rem;
    }

    #cp-editor .cp-popover > button,
    #cp-editor .cp-popover > label {
      display: flex;
      flex-direction: row;
      align-items: center;
      gap: 0.5rem;
      width: 100%;
      padding: 0.375rem 0.5rem;
      border: 0;
      border-radius: 0.25rem;
      background: transparent;
      color: inherit;
      font-size: inherit;
      font-weight: 400;
      text-align: left;
      cursor: pointer;
    }

    #cp-editor .cp-popover > button:hover,
    #cp-editor .cp-popover > label:hover { background: var(--cp-hover); }
    #cp-editor .cp-sort-menu button[aria-pressed="true"] { color: var(--cp-accent); font-weight: 700; }
    #cp-editor .cp-filter-menu .cp-clear { color: var(--cp-accent); }
    #cp-editor .cp-filter-menu input { width: auto; margin: 0; padding: 0; accent-color: var(--cp-accent); }
    #cp-editor .cp-tag-count { margin-left: auto; color: var(--cp-muted); font-size: 0.75rem; }

    #cp-editor .cp-list {
      flex: 1;
      min-width: 0;
      min-height: 0;
      overflow: auto;
      overscroll-behavior: contain;
    }

    #cp-editor .cp-empty { margin: 0; padding: 0.75rem; color: var(--cp-muted); font-size: 0.8125rem; }

    /* 목록: 트리 형태. 폴더 아래 항목은 세로 안내선으로 묶고 행 높이로만 구분한다. */
    #cp-editor .cp-folder-head,
    #cp-editor .cp-item {
      display: flex;
      align-items: center;
      width: 100%;
      min-height: 1.875rem;
    }

    #cp-editor .cp-folder-head {
      gap: 0.375rem;
      padding: 0 0.625rem 0 0.5rem;
      border: 0;
      background: transparent;
      color: var(--cp-text);
      font-size: 0.8125rem;
      font-weight: 700;
      text-align: left;
      cursor: pointer;
    }

    #cp-editor .cp-folder-head:hover { background: var(--cp-hover); }
    #cp-editor .cp-folder-head svg { flex-shrink: 0; }
    #cp-editor .cp-folder-chevron { color: var(--cp-muted); }
    #cp-editor .cp-folder-head[aria-expanded="true"] .cp-folder-chevron { rotate: 90deg; }
    #cp-editor .cp-folder-icon { color: var(--cp-folder-icon); }
    #cp-editor .cp-folder-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    #cp-editor .cp-folder-count { flex-shrink: 0; color: var(--cp-muted); font-size: 0.75rem; font-weight: 400; }
    #cp-editor .cp-folder-head[aria-expanded="false"] + .cp-folder-body { display: none; }
    #cp-editor .cp-folder-body { margin-left: 0.875rem; border-left: 1px solid var(--cp-border); }

    #cp-editor .cp-item:hover { background: var(--cp-hover); }
    #cp-editor .cp-item.is-selected { background: var(--cp-selected); }

    #cp-editor .cp-item-select {
      display: flex;
      flex: 1;
      align-items: center;
      gap: 0.5rem;
      min-width: 0;
      height: 100%;
      padding: 0.375rem 0 0.375rem 0.625rem;
      border: 0;
      background: transparent;
      color: inherit;
      text-align: left;
      cursor: pointer;
    }

    /* 이름 열은 고정 폭으로 맞추고, 더 긴 이름은 말줄임한다. */
    #cp-editor .cp-item-name {
      flex: 0 0 5.5em;
      overflow: hidden;
      font-size: 0.8125rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    #cp-editor .cp-current-badge {
      flex-shrink: 0;
      padding: 0 0.3125rem;
      border-radius: 0.25rem;
      background: var(--cp-accent);
      color: #fff;
      font-size: 0.6875rem;
      font-weight: 700;
      line-height: 1.125rem;
    }

    #cp-editor .cp-preview {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      color: var(--cp-muted);
      font-size: 0.75rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    #cp-editor .cp-delete {
      flex: 0 0 1.5rem;
      height: 1.5rem;
      margin-right: 0.25rem;
      padding: 0;
      border: 0;
      border-radius: 0.25rem;
      background: transparent;
      color: var(--cp-muted);
      font-size: 1rem;
      line-height: 1;
      cursor: pointer;
    }

    #cp-editor .cp-delete:hover:not(:disabled) { background: var(--cp-danger); color: #fff; }
    #cp-editor .cp-delete.is-placeholder { visibility: hidden; }

    /* ── 썸네일 보기: 사이드바 폭은 그대로 두고 칸 최소 폭(이름 5자 안팎)으로 한 행의 개수를 정한다(PC 3개, 모바일 2개) ── */
    #cp-editor.is-grid .cp-items,
    #cp-editor.is-grid .cp-folder-head[aria-expanded="true"] + .cp-folder-body {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(4.75rem, 1fr));
      gap: 0.125rem;
      padding: 0.25rem;
    }

    #cp-editor.is-grid .cp-item { position: relative; min-height: 0; border-radius: 0.5rem; }

    #cp-editor.is-grid .cp-item-select {
      flex-direction: column;
      gap: 0.25rem;
      padding: 0.5rem 0.25rem;
      text-align: center;
    }

    #cp-editor.is-grid .cp-item-name { flex: none; max-width: 100%; font-weight: 600; }
    #cp-editor.is-grid .cp-preview { flex: none; width: 100%; }
    #cp-editor.is-grid .cp-current-badge { position: absolute; top: 0.25rem; left: 0.25rem; }
    #cp-editor.is-grid .cp-delete { position: absolute; top: 0.125rem; right: 0.125rem; margin: 0; }

    #cp-editor .cp-thumb {
      display: grid;
      place-items: center;
      width: 100%;
      max-width: 4rem;
      aspect-ratio: 1;
      overflow: hidden;
      border-radius: 50%;
      background: var(--cp-hover);
      color: var(--cp-muted);
    }

    #cp-editor .cp-thumb img { width: 100%; height: 100%; object-fit: cover; }
    #cp-editor .cp-thumb svg { width: 60%; height: 60%; }

    #cp-editor .cp-add {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      gap: 0.375rem;
      margin: 0.375rem;
      padding: 0.5rem;
      border: 0;
      border-radius: 0.5rem;
      background: var(--cp-accent);
      color: #fff;
      font-size: 0.8125rem;
      font-weight: 700;
      cursor: pointer;
    }

    #cp-editor .cp-add:hover:not(:disabled) { background: var(--cp-accent-hover); }
    #cp-editor .cp-add-count { font-weight: 400; opacity: 0.85; font-variant-numeric: tabular-nums; }

    /* ── 오른쪽 편집 영역 ── */
    #cp-editor .cp-main {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      gap: 0.625rem;
      padding: 0.75rem 1rem;
      overflow: auto;
      overscroll-behavior: contain;
      background: var(--cp-bg);
    }

    #cp-editor label {
      display: flex;
      flex-direction: column;
      flex-shrink: 0;
      gap: 0.375rem;
      min-width: 0;
      font-size: 0.8125rem;
      font-weight: 700;
    }

    #cp-editor input,
    #cp-editor textarea {
      width: 100%;
      padding: 0.5rem 0.625rem;
      border: 1px solid var(--cp-border);
      border-radius: 0.5rem;
      outline: none;
      background: var(--cp-input-bg);
      color: inherit;
      font: inherit;
      font-weight: 400;
    }

    #cp-editor input:focus,
    #cp-editor textarea:focus {
      border-color: var(--cp-accent);
      box-shadow: 0 0 0 0.125rem var(--cp-accent-ring);
    }

    #cp-editor textarea {
      flex: 1;
      min-height: 6em;
      resize: vertical;
      line-height: 1.55;
    }

    /* 이름·작품·태그 묶음 왼쪽에 프로필 이미지. 이미지 폭은 묶음 높이에 맞춘다(스크립트가 지정). */
    #cp-editor .cp-head { display: flex; flex-shrink: 0; gap: 0.75rem; min-width: 0; }
    #cp-editor .cp-head-fields { display: flex; flex: 1; flex-direction: column; gap: 0.625rem; min-width: 0; }
    #cp-editor .cp-avatar { position: relative; flex: none; align-self: flex-start; aspect-ratio: 1; }

    #cp-editor .cp-avatar-view {
      display: grid;
      place-items: center;
      width: 100%;
      height: 100%;
      padding: 0;
      overflow: hidden;
      border: 0;
      border-radius: 50%;
      background: var(--cp-hover);
      color: var(--cp-muted);
      cursor: zoom-in;
    }

    #cp-editor .cp-avatar-view:disabled { opacity: 1; cursor: default; }
    #cp-editor .cp-avatar-view img { width: 100%; height: 100%; object-fit: cover; }
    #cp-editor .cp-avatar-view svg { width: 60%; height: 60%; }

    #cp-editor .cp-avatar-edit {
      display: grid;
      place-items: center;
      position: absolute;
      right: 0;
      bottom: 0;
      width: 1.75rem;
      height: 1.75rem;
      padding: 0;
      border: 1px solid var(--cp-border);
      border-radius: 50%;
      background: var(--cp-bg);
      color: var(--cp-text);
      cursor: pointer;
    }

    #cp-editor .cp-avatar-edit:hover:not(:disabled) { background: var(--cp-hover); }
    #cp-editor .cp-avatar .cp-popover { top: 100%; left: 0; width: 12rem; }
    #cp-editor .cp-image-help { margin: 0.25rem 0 0; padding: 0.375rem 0.5rem 0.25rem; border-top: 1px solid var(--cp-border); color: var(--cp-muted); font-size: 0.6875rem; line-height: 1.4; }

    /* 확대 보기: 편집기 전체를 덮고, 누르면 닫힌다. */
    #cp-editor .cp-zoom {
      position: absolute;
      inset: 0;
      z-index: 3;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 1rem;
      background: #000c;
      cursor: zoom-out;
    }

    #cp-editor .cp-zoom[hidden] { display: none; }
    #cp-editor .cp-zoom img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 0.5rem; }

    /* 사용 작품·태그: 한 줄 가로 스크롤, 스크롤바는 숨기고 PC는 드래그로 이동 */
    #cp-editor .cp-meta { display: flex; flex-direction: column; flex-shrink: 0; gap: 0.25rem; }
    /* 칩 유무('없음' 문구)와 관계없이 행 높이를 칩 높이로 고정해 이미지 크기·행 위치가 프로필마다 같게 한다. */
    #cp-editor .cp-meta-row { display: flex; align-items: center; gap: 0.5rem; min-width: 0; min-height: 1.375rem; }
    #cp-editor .cp-meta-label { flex: 0 0 2rem; color: var(--cp-muted); font-size: 0.75rem; font-weight: 700; }

    #cp-editor .cp-strip {
      display: flex;
      flex: 1;
      gap: 0.25rem;
      min-width: 0;
      overflow-x: auto;
      scrollbar-width: none;
      user-select: none;
      cursor: grab;
    }

    #cp-editor .cp-strip::-webkit-scrollbar { display: none; }
    #cp-editor .cp-strip-empty { color: var(--cp-muted); font-size: 0.75rem; white-space: nowrap; }

    #cp-editor .cp-chip {
      flex-shrink: 0;
      padding: 0 0.4375rem;
      border-radius: 999px;
      background: hsl(var(--cp-hue) var(--cp-chip-bg-s) var(--cp-chip-bg-l));
      color: hsl(var(--cp-hue) 60% var(--cp-chip-text-l));
      font-size: 0.75rem;
      font-weight: 600;
      line-height: 1.375rem;
      white-space: nowrap;
    }

    #cp-editor .cp-chip.is-story { background: var(--cp-hover); color: var(--cp-text); }
    #cp-editor .cp-chip.is-story span { margin-left: 0.25rem; color: var(--cp-muted); font-weight: 400; }

    #cp-editor .cp-information-label { flex: 1 0 auto; min-height: 8em; }
    #cp-editor .cp-information-heading { display: flex; align-items: center; justify-content: space-between; }
    #cp-editor .cp-information-count { color: var(--cp-muted); font-size: 0.75rem; font-weight: 400; font-variant-numeric: tabular-nums; }

    #cp-editor .cp-actions {
      display: flex;
      flex-shrink: 0;
      justify-content: flex-end;
      gap: 0.5rem;
    }

    #cp-editor .cp-button {
      padding: 0.5rem 1rem;
      border: 0;
      border-radius: 0.5rem;
      background: var(--cp-neutral-button);
      color: var(--cp-text);
      font-weight: 700;
      cursor: pointer;
    }

    #cp-editor .cp-button:hover:not(:disabled) { background: var(--cp-neutral-button-hover); }
    #cp-editor .cp-button.is-primary { background: var(--cp-accent); color: #fff; }
    #cp-editor .cp-button.is-primary:hover:not(:disabled) { background: var(--cp-accent-hover); }

    #cp-editor button:disabled { opacity: 0.5; cursor: not-allowed; }
    #cp-editor[aria-busy="true"] button:disabled { cursor: wait; }

    @media (max-width: 47.5rem) {
      #cp-editor .cp-sidebar { flex-basis: 36%; }
      #cp-editor.is-grid .cp-items,
      #cp-editor.is-grid .cp-folder-head[aria-expanded="true"] + .cp-folder-body { grid-template-columns: repeat(auto-fill, minmax(3.25rem, 1fr)); }
      #cp-editor .cp-toolbar { gap: 0; padding: 0.25rem; }
      /* 아이콘 6개가 좁은 사이드바 폭 안에 들어가도록 함께 줄어든다. */
      #cp-editor .cp-icon { flex: 1 1 1.75rem; width: auto; min-width: 0; }
      #cp-editor .cp-icon svg { width: 1rem; height: 1rem; }
      /* 검색칸은 아이콘 자리만 차지하고, 입력창은 펼칠 때 툴바 전체를 덮는다. */
      #cp-editor .cp-search-slot { display: contents; }
      #cp-editor .cp-search-toggle { display: grid; }
      #cp-editor .cp-search {
        top: 0.25rem;
        left: 0.25rem;
        width: calc(100% - 0.5rem);
        height: calc(100% - 0.5rem);
        font-size: 1rem;
        visibility: hidden;
      }
      #cp-editor .cp-toolbar.is-searching .cp-search { visibility: visible; }
      #cp-editor .cp-item-select { gap: 0.375rem; padding-left: 0.375rem; }
      #cp-editor .cp-item-name { flex-basis: 4.5em; }
      #cp-editor .cp-folder-head { padding: 0 0.375rem 0 0.25rem; }
      #cp-editor .cp-folder-body { margin-left: 0.5rem; }
      #cp-editor .cp-delete { margin-right: 0.125rem; }
      #cp-editor .cp-add { margin: 0.25rem; padding: 0.4375rem; }
      #cp-editor .cp-add-label { display: none; }
      #cp-editor .cp-main,
      #cp-editor .cp-head,
      #cp-editor .cp-head-fields { gap: 0.375rem; }
      #cp-editor .cp-main { padding: 0.5rem; }
      #cp-editor label { gap: 0.25rem; }
      #cp-editor input, #cp-editor textarea { padding: 0.375rem; font-size: 1rem; }
      #cp-editor .cp-actions { gap: 0.25rem; }
      #cp-editor .cp-actions .cp-button { flex: 1 1 auto; min-width: 0; padding: 0.5rem 0.25rem; font-size: 0.8rem; }
    }
  `;

  // ── 사이트 팝업 식별 및 인증 세션 읽기 (저장하지 않음) ──
  function installStyle() {
    if (document.getElementById('cp-editor-style')) return;

    const style = document.createElement('style');
    style.id = 'cp-editor-style';
    style.textContent = STYLE;
    document.head.append(style);
  }

  // 이미지 업로드로 사이트 수정·추가 화면을 열면 제목이 바뀌므로 편집기가 붙은 팝업도 찾는다.
  function findProfileDialog() {
    return [...document.querySelectorAll('[role="dialog"]')].find((dialog) => {
      return dialog.querySelector('#cp-editor')
        || dialog.querySelector('h2')?.textContent.trim() === DIALOG_TITLE;
    });
  }

  function getChatId() {
    return location.pathname.match(/\/episodes\/([a-f0-9]+)/i)?.[1] ?? null;
  }

  // 작품 상세의 '기본 설정' 팝업: 선택은 사이트가 메모리에만 들고 있다가 새 대화를 시작할 때 쓴다.
  // 작품 상세 페이지(/detail/작품ID)에서 열리거나, 홈·대화방 등 어디서든 띄운 스토리 정보 팝업에서 열린다.
  // 스토리 정보 팝업은 주소에 작품 ID가 없을 수 있어 팝업 안의 작품 상세 링크에서 읽는다.
  function getDetailStoryId() {
    const detailLink = document.querySelector('[role="dialog"] a[href^="/detail/"]');
    return (detailLink?.getAttribute('href') ?? location.pathname).match(/^\/detail\/([a-f0-9]+)/i)?.[1] ?? null;
  }

  // 대화방 팝업은 헤더가 팝업 바로 아래에, 작품 상세 팝업은 헤더·목록을 감싼 래퍼 안에 있다.
  // 대화방 주소에서도 스토리 정보의 작품 상세 팝업이 열리므로 주소가 아닌 이 구조로 둘을 구분한다.
  function findDialogHeader(dialog) {
    const title = dialog.querySelector('h2');
    return title?.closest('[class~="group/dialogHeader"]') ?? title?.parentElement ?? null;
  }

  function getAccessToken() {
    return document.cookie.match(/(?:^|;\s*)access_token=([^;]+)/)?.[1] ?? null;
  }

  function unwrapData(response) {
    return response?.data ?? response;
  }

  // ── API 통신: 브라우저 HTTP 캐시를 사용하거나 남기지 않음 ──
  async function apiRequest(baseUrl, method, path, body) {
    const accessToken = getAccessToken();
    if (!accessToken) {
      throw new Error('로그인 세션을 찾지 못했습니다.');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          platform: 'web',
          'wrtn-locale': 'ko-KR',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

      const text = await response.text();
      let responseBody = null;

      if (text) {
        try {
          responseBody = JSON.parse(text);
        } catch (_) {
          responseBody = text;
        }
      }

      if (!response.ok) {
        const serverMessage = responseBody?.message ?? responseBody?.data?.message;
        throw new Error(serverMessage || `API 요청 실패 (${response.status})`);
      }

      return responseBody;
    } catch (error) {
      if (error.name === 'AbortError') {
        throw new Error('API 응답 시간이 초과되었습니다.');
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  function profileRequest(method, path, body) {
    return apiRequest(PROFILE_API_BASE, method, path, body);
  }

  function chatRequest(method, path, body) {
    return apiRequest(CHAT_API_BASE, method, path, body);
  }

  // ── 원본 데이터 조회 ──
  // 계정 ID는 페이지가 유지되는 동안만 메모리에 둔다.
  let accountIdRequest = null;

  function getAccountProfileId() {
    accountIdRequest ??= profileRequest('GET', '/profiles').then((response) => {
      const profile = unwrapData(response);
      const profileId = profile?._id ?? profile?.id;
      if (!profileId) {
        throw new Error('계정 프로필 ID를 가져오지 못했습니다.');
      }
      return profileId;
    }).catch((error) => {
      accountIdRequest = null;
      throw error;
    });
    return accountIdRequest;
  }

  async function loadChatProfiles(profileId) {
    const response = await profileRequest(
      'GET',
      `/profiles/${profileId}/chat-profiles`,
    );
    const data = unwrapData(response);
    const profiles = data?.chatProfiles ?? data;

    if (!Array.isArray(profiles)) {
      throw new Error('대화 프로필 목록 응답 형식이 올바르지 않습니다.');
    }

    return profiles.map((profile) => ({
      id: profile._id ?? profile.id,
      name: profile.name ?? '',
      information: profile.information ?? '',
      imageUrl: profile.imageUrl ?? '',
      createdAt: profile.createdAt ?? null,
      updatedAt: profile.updatedAt ?? null,
      current: false,
    }));
  }

  // 제작자 추천 프로필은 대화마다 복사본이 생기며(isCopied), 수정·적용은 대화 API로 한다.
  async function loadRecommendedProfiles(chatId) {
    const data = unwrapData(await chatRequest('GET', `/v3/chats/${chatId}/recommended-chat-profiles`));
    const profiles = data?.recommendedChatProfiles;

    if (!Array.isArray(profiles)) {
      throw new Error('제작자 추천 프로필 응답 형식이 올바르지 않습니다.');
    }

    return { isCopied: data.isCopied === true, profiles: profiles.map(toRecommendedProfile) };
  }

  function toRecommendedProfile(profile) {
    return {
      id: profile._id,
      // 사이트 수정 화면과 같이 치환 전 이름(rawName)을 편집한다.
      name: profile.rawName ?? profile.name ?? '',
      information: profile.information ?? '',
      imageUrl: profile.imageUrl ?? '',
      recommended: true,
      current: false,
    };
  }

  // 작품 상세의 제작자 추천은 사이트와 같이 작품 정보에서 받는다.
  async function loadStoryRecommendedProfiles(storyId) {
    const story = unwrapData(await profileRequest('GET', `/stories/${storyId}`));
    const profiles = story?.recommendedChatProfiles;

    if (!Array.isArray(profiles)) {
      throw new Error('작품 정보 응답 형식이 올바르지 않습니다.');
    }

    return { isCopied: false, profiles: profiles.map(toRecommendedProfile) };
  }

  // 프로필을 지정한 적 없는 대화는 응답에 chatProfile이 없다.
  async function loadChat(chatId) {
    const chat = unwrapData(await chatRequest('GET', `/v3/chats/${chatId}`));
    return {
      profileId: chat?.chatProfile?._id ?? null,
      story: { id: chat?.story?._id ?? null, name: chat?.story?.name ?? '' },
      createdAt: chat?.createdAt ?? null,
    };
  }

  // 갱신에 필요한 ID와 생성 시각만 남겨 대화 본문 등은 메모리에 쌓지 않는다.
  async function loadAllChats() {
    const chats = [];
    let cursor = null;

    do {
      const query = new URLSearchParams({ limit: String(CHAT_PAGE_SIZE) });
      if (cursor) query.set('cursor', cursor);
      const data = unwrapData(await chatRequest('GET', `/v3/chats?${query}`));
      if (!Array.isArray(data?.chats)) {
        throw new Error('대화 목록 응답 형식이 올바르지 않습니다.');
      }
      for (const chat of data.chats) chats.push({ id: chat._id, createdAt: chat.createdAt });
      cursor = data.nextCursor;
    } while (cursor);

    return chats;
  }

  // 작품 상세에는 대화가 없어 currentChat은 null이다.
  async function loadProfileState(chatMode) {
    const chatId = chatMode ? getChatId() : null;
    const storyId = chatMode ? null : getDetailStoryId();
    if (!chatId && !storyId) {
      throw new Error('대화 또는 작품 ID를 찾지 못했습니다.');
    }

    const profileId = await getAccountProfileId();
    if (storyId) {
      const [profiles, recommended] = await Promise.all([
        loadChatProfiles(profileId),
        loadStoryRecommendedProfiles(storyId),
      ]);
      return { profileId, profiles, recommended, currentChat: null };
    }

    const [profiles, recommended, currentChat] = await Promise.all([
      loadChatProfiles(profileId),
      loadRecommendedProfiles(chatId),
      loadChat(chatId),
    ]);
    return { profileId, profiles, recommended, currentChat };
  }

  // ── 영구 저장: 폴더 보기·사이드바 숨김·썸네일 보기 설정과 계정별 작품·프로필 사용 카운트 ──
  // { version, showFolders, hideSidebar, gridView, accounts: { [계정ID]: { updatedAt, lastChatCreatedAt,
  //   stories: { [작품ID]: { name, profiles: { [프로필ID]: 대화 수 } } } } } }
  function createStore() {
    return { version: STORAGE_VERSION, showFolders: false, hideSidebar: false, gridView: false, accounts: {} };
  }

  function loadStore() {
    const store = GM_getValue(STORAGE_KEY, null);
    return store?.version === STORAGE_VERSION ? store : createStore();
  }

  // 다른 탭의 변경을 덮어쓰지 않도록 항상 최신 값을 읽은 뒤 수정한다.
  function updateStore(update) {
    const store = loadStore();
    update(store);
    GM_setValue(STORAGE_KEY, store);
  }

  function changeProfileCount(account, story, profileId, delta) {
    const entry = account.stories[story.id] ??= { name: story.name, profiles: {} };
    if (story.name) entry.name = story.name;

    const count = (entry.profiles[profileId] ?? 0) + delta;
    if (count > 0) {
      entry.profiles[profileId] = count;
    } else {
      delete entry.profiles[profileId];
    }

    if (!Object.keys(entry.profiles).length) delete account.stories[story.id];
  }

  // ── 폴더 갱신: 모든 대화의 프로필을 조회해 카운트를 다시 만든다. 팝업을 닫아도 계속 진행 ──
  const sync = { running: false, done: 0, total: 0 };
  // 팝업은 한 번에 하나만 열리므로 마지막으로 연 편집기만 진행 상황을 받는다.
  let syncListener = null;

  function notifySync(result) {
    syncListener?.(result);
  }

  async function syncFolders(accountId) {
    if (sync.running) return;

    Object.assign(sync, { running: true, done: 0, total: 0 });
    notifySync();
    let result;

    try {
      const startedAt = new Date().toISOString();
      const chats = await loadAllChats();
      // 목록에 포함된 가장 늦은 생성 시각 이후의 대화만 새 대화로 센다.
      const lastChatCreatedAt = chats.reduce((latest, chat) => {
        return Date.parse(chat.createdAt) > Date.parse(latest ?? '') ? chat.createdAt : latest;
      }, null) ?? startedAt;
      const account = { updatedAt: startedAt, lastChatCreatedAt, stories: {} };
      let next = 0;

      sync.total = chats.length;
      notifySync();

      async function work() {
        while (next < chats.length) {
          const chat = await loadChat(chats[next++].id);
          if (chat.profileId && chat.story.id) {
            changeProfileCount(account, chat.story, chat.profileId, 1);
          }
          sync.done += 1;
          notifySync();
        }
      }

      await Promise.all(Array.from({ length: SYNC_CONCURRENCY }, work));
      updateStore((store) => {
        store.accounts[accountId] = account;
      });
      result = { ok: true };
    } catch (error) {
      console.error('[대화 프로필 편집기] 폴더 갱신 실패', error);
      result = { error };
    } finally {
      sync.running = false;
      notifySync(result);
    }
  }

  // ── 새 대화 감지: 대화방에 들어갈 때 생성 시각이 기준보다 늦으면 카운트에 더한다 ──
  let checkedChatId = null;

  async function countNewChat() {
    const chatId = getChatId();
    if (!chatId || chatId === checkedChatId || sync.running) return;
    checkedChatId = chatId;
    if (!Object.keys(loadStore().accounts).length) return;

    try {
      const accountId = await getAccountProfileId();
      if (!loadStore().accounts[accountId]) return;

      const chat = await loadChat(chatId);
      if (!chat.profileId || !chat.story.id) return;

      updateStore((store) => {
        const account = store.accounts[accountId];
        if (!account || !(Date.parse(chat.createdAt) > Date.parse(account.lastChatCreatedAt))) return;
        account.lastChatCreatedAt = chat.createdAt;
        changeProfileCount(account, chat.story, chat.profileId, 1);
      });
    } catch (error) {
      console.error('[대화 프로필 편집기] 새 대화 확인 실패', error);
    }
  }

  // ── 태그: 정보의 값을 구분자로 나눠 2개 이상 프로필이 공유하는 짧은 단어만 사용 ──
  function extractTokens(information) {
    const tokens = new Set();

    for (const line of information.split('\n')) {
      const value = line.replace(/^[^:=]*[:=]/, '');
      for (const part of value.split(/[,+·/↔()[\]{}"'|;:=]/)) {
        const token = part.replace(/\s+/g, '').normalize('NFC').toLocaleLowerCase('ko');
        if (token && token.length <= TAG_MAX_LENGTH) tokens.add(token);
      }
    }

    return tokens;
  }

  function buildTagIndex(profiles) {
    const tokensByProfile = new Map();
    const counts = new Map();

    for (const profile of profiles) {
      const tokens = extractTokens(profile.information);
      tokensByProfile.set(profile, tokens);
      tokens.forEach((token) => counts.set(token, (counts.get(token) ?? 0) + 1));
    }

    const tags = [...counts]
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'));
    const rank = new Map(tags.map(([tag], index) => [tag, index]));

    return {
      tags,
      has(tag) {
        return rank.has(tag);
      },
      hasAll(profile, required) {
        const tokens = tokensByProfile.get(profile);
        return required.every((tag) => tokens?.has(tag));
      },
      tagsOf(profile) {
        return [...(tokensByProfile.get(profile) ?? [])]
          .filter((token) => rank.has(token))
          .sort((a, b) => rank.get(a) - rank.get(b));
      },
    };
  }

  // 같은 단어는 항상 같은 색이 되도록 단어에서 색상값을 만든다.
  function tagHue(tag) {
    let hue = 0;
    for (const character of tag) hue = (hue * 31 + character.codePointAt(0)) % 360;
    return hue;
  }

  function chipMarkup(tag) {
    return `<span class="cp-chip" style="--cp-hue:${tagHue(tag)}">${escapeHtml(tag)}</span>`;
  }

  // 스크롤바 없는 가로 줄: 터치는 기본 스크롤, 마우스는 드래그로 이동하고 놓으면 관성으로 이어서 미끄러진다.
  const DRAG_FRICTION = 0.95; // 프레임당 속도 유지 비율
  const DRAG_MIN_SPEED = 0.02; // 이 속도(px/ms) 아래로 떨어지면 멈춘다.

  function enableDragScroll(strip) {
    let glideFrame = 0;

    strip.addEventListener('pointerdown', (event) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      cancelAnimationFrame(glideFrame);

      let lastX = event.clientX;
      let lastTime = event.timeStamp;
      let velocity = 0;

      const move = (moveEvent) => {
        const deltaX = moveEvent.clientX - lastX;
        const elapsed = Math.max(1, moveEvent.timeStamp - lastTime);
        strip.scrollLeft -= deltaX;
        velocity = deltaX / elapsed;
        lastX = moveEvent.clientX;
        lastTime = moveEvent.timeStamp;
      };

      const stop = (upEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', stop);
        // 놓기 직전에 멈춰 있었다면 관성을 주지 않는다.
        if (upEvent.timeStamp - lastTime > 100) return;

        let previous = performance.now();
        const glide = (now) => {
          const elapsed = now - previous;
          previous = now;
          strip.scrollLeft -= velocity * elapsed;
          velocity *= DRAG_FRICTION ** (elapsed / 16);
          if (Math.abs(velocity) > DRAG_MIN_SPEED) glideFrame = requestAnimationFrame(glide);
        };
        glideFrame = requestAnimationFrame(glide);
      };

      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', stop);
    });
  }

  // ── 사이트 화면: 숨겨 두고, 데이터는 API로 읽는다. 사이트 기능(선택·이미지 업로드)을 쓸 때만 조작한다 ──
  // 헤더와 편집기를 뺀 사이트 화면(목록, 이미지 업로드 때 여는 수정·추가 화면)을 모두 숨긴다.
  // 헤더에서 팝업까지 올라가며, 헤더·편집기를 품지 않은 형제를 숨긴다(래퍼 구조도 같은 규칙).
  function hideNativeProfileList(dialog) {
    const header = findDialogHeader(dialog);
    const hidden = [];

    for (let kept = header; kept && kept !== dialog; kept = kept.parentElement) {
      for (const sibling of kept.parentElement.children) {
        if (sibling !== kept && sibling.id !== 'cp-editor') hidden.push(sibling);
      }
    }

    for (const child of hidden) {
      if (child.style.visibility === 'hidden') continue;
      child.style.cssText = [
        'position:absolute!important',
        'inset:0!important',
        'width:0!important',
        'height:0!important',
        'overflow:hidden!important',
        'display:block!important',
        'visibility:hidden!important',
        'pointer-events:none!important',
      ].join(';');
    }
  }

  // 사이트 목록 항목은 HTML에 프로필 ID가 없고, React가 목록 key로 프로필 ID를 들고 있다.
  // 항목에서 위로 올라가며 처음 만나는 key가 그 프로필의 ID다.
  function nativeProfileId(item) {
    const fiberKey = Object.keys(item).find((key) => key.startsWith('__reactFiber$'));
    for (let fiber = item[fiberKey]; fiber; fiber = fiber.return) {
      if (fiber.key) return fiber.key;
    }
    return null;
  }

  // 사이트 수정·추가 화면만 이미지 파일 입력을 가진다. container는 헤더와 편집기를 함께 품은 요소다.
  function findNativeForm(container) {
    return [...container.children].find((child) => {
      return child.id !== 'cp-editor' && child.querySelector('input[type="file"]');
    });
  }

  function escapeHtml(value) {
    const replacements = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };

    return String(value).replace(/[&<>"']/g, (character) => {
      return replacements[character];
    });
  }

  // ── 검색 및 정렬: 날짜 누락 항목은 양방향 모두 마지막에 배치 ──
  const SORT_OPTIONS = [
    { value: 'created-asc', label: '생성일자 오름차순', field: 'createdAt', direction: 1 },
    { value: 'created-desc', label: '생성일자 내림차순', field: 'createdAt', direction: -1 },
    { value: 'updated-asc', label: '마지막수정일 오름차순', field: 'updatedAt', direction: 1 },
    { value: 'updated-desc', label: '마지막수정일 내림차순', field: 'updatedAt', direction: -1 },
    { value: 'name', label: '이름순 (가나다순)' },
  ];

  function matchesQuery(profiles, query) {
    const keyword = query.trim().normalize('NFC').toLocaleLowerCase('ko');
    return profiles.filter((profile) => [profile.name, profile.information].some((text) => {
      return text.normalize('NFC').toLocaleLowerCase('ko').includes(keyword);
    }));
  }

  function getVisibleProfiles(profiles, query, sortMode) {
    const option = SORT_OPTIONS.find((item) => item.value === sortMode)
      ?? SORT_OPTIONS.find((item) => item.value === DEFAULT_SORT_MODE);
    const byName = (a, b) => a.name.localeCompare(b.name, 'ko');
    return matchesQuery(profiles, query).sort((a, b) => {
      if (!option.field) return byName(a, b);
      const left = Date.parse(a[option.field]);
      const right = Date.parse(b[option.field]);
      if (!Number.isFinite(left) || !Number.isFinite(right)) {
        return Number(!Number.isFinite(left)) - Number(!Number.isFinite(right)) || byName(a, b);
      }
      return (left - right) * option.direction || byName(a, b);
    });
  }

  // 정렬·태그 필터·폴더 접힘은 새로고침 전까지 메모리에만 유지한다.
  const viewState = {
    sortMode: DEFAULT_SORT_MODE,
    selectedTags: new Set(),
    collapsedFolders: new Set(),
  };
  const UNSET_FOLDER_KEY = 'unset';
  const RECOMMENDED_FOLDER_KEY = 'recommended';

  // ── 편집기 마크업 ──
  function createEditorMarkup() {
    return `
      <aside class="cp-sidebar">
        <div class="cp-toolbar">
          <div class="cp-search-slot">
            <button class="cp-icon cp-search-toggle" type="button" title="검색" aria-label="검색" aria-pressed="false">${ICONS.search}</button>
            <input class="cp-search" type="search" placeholder="이름·내용 검색" aria-label="프로필 이름과 내용 검색" autocomplete="off">
          </div>
          <button class="cp-icon cp-folder-toggle" type="button" title="폴더 보기" aria-label="폴더 보기" aria-pressed="false">${ICONS.folder}</button>
          <button class="cp-icon cp-collapse-all" type="button"></button>
          <button class="cp-icon cp-view-toggle" type="button"></button>
          <button class="cp-icon cp-filter-toggle" type="button" title="태그 필터" aria-label="태그 필터" aria-expanded="false">${ICONS.filter}<span class="cp-filter-count" hidden></span></button>
          <button class="cp-icon cp-sort" type="button" aria-label="프로필 정렬" aria-expanded="false">${ICONS.sort}</button>
          <div class="cp-popover cp-filter-menu" role="group" aria-label="태그 필터" hidden></div>
          <div class="cp-popover cp-sort-menu" role="group" aria-label="정렬 기준" hidden>
            ${SORT_OPTIONS.map((option) => `
              <button type="button" data-sort="${option.value}">${option.label}</button>
            `).join('')}
          </div>
        </div>
        <div class="cp-list"></div>
        <button class="cp-add" type="button" title="프로필 추가">+ <span class="cp-add-label">프로필 추가</span><span class="cp-add-count"></span></button>
      </aside>
      <div class="cp-main">
        <div class="cp-head">
          <div class="cp-avatar">
            <button class="cp-avatar-view" type="button" aria-label="프로필 이미지 크게 보기"></button>
            <button class="cp-avatar-edit" type="button" title="프로필 이미지 변경" aria-label="프로필 이미지 변경" aria-expanded="false">${ICONS.pencil}</button>
            <div class="cp-popover cp-image-menu" role="group" aria-label="프로필 이미지" hidden>
              <button type="button" data-image="upload">이미지 업로드</button>
              <button type="button" data-image="default">기본 이미지 적용</button>
              <p class="cp-image-help">PNG, JPG, WEBP만 업로드 가능, 5MB 이하</p>
            </div>
          </div>
          <div class="cp-head-fields">
            <label>
              이름
              <input class="cp-name" maxlength="12" placeholder="나의 이름">
            </label>
            <div class="cp-meta">
              <div class="cp-meta-row">
                <span class="cp-meta-label">작품</span>
                <div class="cp-strip cp-story-strip"></div>
              </div>
              <div class="cp-meta-row">
                <span class="cp-meta-label">태그</span>
                <div class="cp-strip cp-tag-strip"></div>
              </div>
            </div>
          </div>
        </div>
        <label class="cp-information-label">
          <span class="cp-information-heading">
            <span>정보</span>
            <span class="cp-information-count">0/500</span>
          </span>
          <textarea class="cp-information" maxlength="500" placeholder="나이, 성별, 외형 등"></textarea>
        </label>
        <div class="cp-actions">
          <button class="cp-button cp-use" type="button">이 프로필 사용</button>
          <button class="cp-button cp-save is-primary" type="button">적용</button>
        </div>
      </div>
      <div class="cp-zoom" hidden><img alt="프로필 이미지 확대"></div>
    `;
  }

  // ── 팝업별 임시 상태: 닫으면 폐기하며 재개방 시 새로 조회 ──
  // reopen: 작품 상세에서 '이 프로필 사용' 뒤 사이트가 닫은 팝업을 다시 열기 위한 연결
  //   { request(status): 닫히면 다시 열도록 요청, status: 다시 열린 팝업이면 보여 줄 안내 }
  async function enhanceDialog(dialog, reopen) {
    if (dialog.querySelector('#cp-editor')) return;

    // 대화방이면 대화 API로 적용하고, 작품 상세면 사이트 선택 기능으로 적용한다.
    const title = dialog.querySelector('h2');
    const header = findDialogHeader(dialog);
    // 헤더와 같은 부모(대화방은 팝업, 작품 상세는 래퍼) 안에 편집기를 둔다.
    const container = header?.parentElement ?? dialog;
    const chatMode = container === dialog && Boolean(getChatId());

    const root = document.createElement('section');
    root.id = 'cp-editor';
    root.innerHTML = createEditorMarkup();
    container.append(root);

    header?.classList.add('cp-header');
    const status = document.createElement('span');
    status.className = 'cp-status';
    status.textContent = '프로필 정보를 불러오는 중...';
    // 작품 상세는 제목·설명이 한 칸에 묶여 있어 그 칸 뒤에 둔다.
    (title?.parentElement === header ? title : title?.closest('.cp-header > *'))?.after(status);

    function createHeaderButton(icon, label) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cp-header-button';
      button.title = label;
      button.setAttribute('aria-label', label);
      button.innerHTML = icon;
      return button;
    }

    const sidebarButton = createHeaderButton(ICONS.sidebar, '사이드바 닫기');
    const syncButton = createHeaderButton(ICONS.sync, '폴더 갱신');
    const closeButton = header?.querySelector('button[aria-label="닫기"]');
    // 닫기 버튼은 사이트가 다시 그리는 묶음(프로필 수·닫기) 안에 있어, 순서가 섞이지 않게 묶음 밖 앞에 둔다.
    const nativeActions = closeButton?.closest('.cp-header > *');
    if (nativeActions) nativeActions.before(sidebarButton, syncButton); else header?.append(sidebarButton, syncButton);

    const list = root.querySelector('.cp-list');
    const toolbar = root.querySelector('.cp-toolbar');
    const searchToggle = root.querySelector('.cp-search-toggle');
    const searchInput = root.querySelector('.cp-search');
    const folderToggle = root.querySelector('.cp-folder-toggle');
    const collapseAllButton = root.querySelector('.cp-collapse-all');
    const viewToggle = root.querySelector('.cp-view-toggle');
    const headFields = root.querySelector('.cp-head-fields');
    const avatar = root.querySelector('.cp-avatar');
    const avatarView = root.querySelector('.cp-avatar-view');
    const avatarEditButton = root.querySelector('.cp-avatar-edit');
    const imageMenu = root.querySelector('.cp-image-menu');
    const zoom = root.querySelector('.cp-zoom');
    const zoomImage = zoom.querySelector('img');
    const filterButton = root.querySelector('.cp-filter-toggle');
    const filterCount = root.querySelector('.cp-filter-count');
    const filterMenu = root.querySelector('.cp-filter-menu');
    const sortButton = root.querySelector('.cp-sort');
    const sortMenu = root.querySelector('.cp-sort-menu');
    const nameInput = root.querySelector('.cp-name');
    const storyStrip = root.querySelector('.cp-story-strip');
    const tagStrip = root.querySelector('.cp-tag-strip');
    const informationInput = root.querySelector('.cp-information');
    const addButton = root.querySelector('.cp-add');
    const addCount = root.querySelector('.cp-add-count');
    const useButton = root.querySelector('.cp-use');
    const informationCount = root.querySelector('.cp-information-count');
    const saveButton = root.querySelector('.cp-save');

    let accountProfileId = null;
    let profiles = [];
    let recommended = { isCopied: false, profiles: [] };
    let currentChat = null;
    // 현재 프로필: 대화방은 대화 정보로 매번 받고, 작품 상세는 팝업을 열 때 사이트 목록에서 한 번 읽는다
    // (작품 상세에서 현재 프로필을 바꾸면 팝업을 새로 열기 때문이다).
    let currentProfileId = null;
    let selected = null;
    // 편집 중인 이미지 URL. 적용을 눌러야 저장되며 빈 값은 기본 이미지다.
    let formImageUrl = '';
    let busy = true;
    const savedStore = loadStore();
    let showFolders = savedStore.showFolders;
    let hideSidebar = Boolean(savedStore.hideSidebar);
    let gridView = Boolean(savedStore.gridView);
    let folderAccount = null;
    let folderKeys = [];
    let tagIndex = buildTagIndex([]);

    enableDragScroll(storyStrip);
    enableDragScroll(tagStrip);

    function setStatus(message) {
      status.textContent = message;
    }

    function setBusy(nextBusy) {
      busy = nextBusy;
      render({ syncForm: false });
    }

    function updateInformationCount() {
      informationCount.textContent = `${informationInput.value.length}/${informationInput.maxLength}`;
    }

    informationInput.addEventListener('input', updateInformationCount);

    function createItem(profile) {
      const item = document.createElement('div');
      item.className = `cp-item${profile === selected ? ' is-selected' : ''}`;

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cp-item-select';
      // 이미지는 썸네일 보기에서만 불러온다.
      const thumb = gridView
        ? `<span class="cp-thumb">${profile.imageUrl ? `<img src="${escapeHtml(profile.imageUrl)}" alt="" loading="lazy">` : ICONS.person}</span>`
        : '';
      button.innerHTML = `
        ${profile.current ? '<span class="cp-current-badge">현재</span>' : ''}
        ${thumb}
        <span class="cp-item-name">${escapeHtml(profile.name || '이름 없음')}</span>
        <span class="cp-preview">${escapeHtml(profile.information)}</span>
      `;
      button.disabled = busy;
      button.addEventListener('click', () => {
        selected = profile;
        render();
      });

      const deleteButton = document.createElement('button');
      deleteButton.type = 'button';
      deleteButton.className = 'cp-delete';
      deleteButton.textContent = '×';
      deleteButton.title = '프로필 삭제';
      deleteButton.setAttribute('aria-label', `${profile.name || '이름 없음'} 프로필 삭제`);
      deleteButton.disabled = busy || !profile.id || profile.current || !accountProfileId;
      deleteButton.addEventListener('click', () => deleteProfile(profile));
      // 제작자 추천은 삭제할 수 없다. 목록 열 정렬을 위해 자리만 남긴다.
      if (profile.recommended) {
        deleteButton.disabled = true;
        deleteButton.classList.add('is-placeholder');
        deleteButton.setAttribute('aria-hidden', 'true');
        deleteButton.tabIndex = -1;
      }

      item.append(button, deleteButton);
      return item;
    }

    function createFolder(folderKey, folderName, members) {
      const folder = document.createElement('div');
      const head = document.createElement('button');
      const body = document.createElement('div');

      head.type = 'button';
      head.className = 'cp-folder-head';
      head.setAttribute('aria-expanded', String(!viewState.collapsedFolders.has(folderKey)));
      head.innerHTML = `${ICONS.chevron}${ICONS.folderSmall}<span class="cp-folder-name">${escapeHtml(folderName)}</span><span class="cp-folder-count">${members.length}</span>`;
      head.addEventListener('click', () => {
        if (!viewState.collapsedFolders.delete(folderKey)) viewState.collapsedFolders.add(folderKey);
        head.setAttribute('aria-expanded', String(!viewState.collapsedFolders.has(folderKey)));
        updateCollapseAllButton();
      });

      body.className = 'cp-folder-body';
      members.forEach((profile) => body.append(createItem(profile)));
      folder.append(head, body);
      return folder;
    }

    // 펼친 폴더가 하나라도 있으면 전체 접기, 모두 접혀 있으면 전체 펼치기로 동작한다.
    function updateCollapseAllButton() {
      const allCollapsed = folderKeys.length > 0
        && folderKeys.every((key) => viewState.collapsedFolders.has(key));
      const label = allCollapsed ? '전체 펼치기' : '전체 접기';
      collapseAllButton.innerHTML = allCollapsed ? ICONS.expand : ICONS.collapse;
      collapseAllButton.title = label;
      collapseAllButton.setAttribute('aria-label', label);
      collapseAllButton.disabled = !folderKeys.length;
    }

    collapseAllButton.addEventListener('click', () => {
      const allCollapsed = folderKeys.every((key) => viewState.collapsedFolders.has(key));
      folderKeys.forEach((key) => {
        if (allCollapsed) viewState.collapsedFolders.delete(key); else viewState.collapsedFolders.add(key);
      });
      renderList();
    });

    // 버튼은 누르면 바뀔 보기를 보여준다.
    function updateViewToggle() {
      const label = gridView ? '목록 보기' : '썸네일 보기';
      viewToggle.innerHTML = gridView ? ICONS.list : ICONS.grid;
      viewToggle.title = label;
      viewToggle.setAttribute('aria-label', label);
    }

    viewToggle.addEventListener('click', () => {
      gridView = !gridView;
      updateStore((store) => {
        store.gridView = gridView;
      });
      renderList();
    });

    // 저장소는 읽을 때마다 복사본이 만들어지므로 목록을 불러올 때와 폴더 갱신 직후에만 읽는다.
    function loadFolderAccount() {
      folderAccount = accountProfileId ? loadStore().accounts[accountProfileId] ?? null : null;
    }

    // 목록만 갱신하여 검색·정렬·필터 시 편집 중 입력을 보존한다.
    function renderList() {
      const selectedTags = [...viewState.selectedTags];
      const sorted = getVisibleProfiles(profiles, searchInput.value, viewState.sortMode);
      const visible = selectedTags.length
        ? sorted.filter((profile) => tagIndex.hasAll(profile, selectedTags))
        : sorted;
      const account = showFolders ? folderAccount : null;
      // 제작자 추천은 폴더 보기와 무관하게 항상 맨 위 폴더로 묶고, 사이트 순서를 유지한다.
      const recommendedMatches = matchesQuery(recommended.profiles, searchInput.value);
      const visibleRecommended = selectedTags.length
        ? recommendedMatches.filter((profile) => tagIndex.hasAll(profile, selectedTags))
        : recommendedMatches;

      list.replaceChildren();
      root.classList.toggle('is-grid', gridView);

      folderKeys = [];

      if (visibleRecommended.length) {
        folderKeys.push(RECOMMENDED_FOLDER_KEY);
        list.append(createFolder(RECOMMENDED_FOLDER_KEY, '제작자 추천', visibleRecommended));
      }

      if (account) {
        // 폴더 위치는 폴더 안에서 정렬상 가장 앞선 프로필의 위치를 따른다. 미설정도 하나의 폴더로 다룬다.
        const order = new Map(visible.map((profile, index) => [profile, index]));
        const folders = [];
        const placed = new Set();
        const stories = Object.entries(account.stories)
          .sort(([, a], [, b]) => a.name.localeCompare(b.name, 'ko'));

        for (const [storyId, story] of stories) {
          const members = visible.filter((profile) => story.profiles[profile.id]);
          if (!members.length) continue;
          members.forEach((profile) => placed.add(profile));
          folders.push({ key: storyId, name: story.name || '이름 없는 작품', members });
        }

        const unset = visible.filter((profile) => !placed.has(profile));
        if (unset.length) folders.push({ key: UNSET_FOLDER_KEY, name: '미설정', members: unset });

        folders
          .sort((a, b) => order.get(a.members[0]) - order.get(b.members[0]))
          .forEach((folder) => {
            folderKeys.push(folder.key);
            list.append(createFolder(folder.key, folder.name, folder.members));
          });
      } else {
        const items = document.createElement('div');
        items.className = 'cp-items';
        visible.forEach((profile) => items.append(createItem(profile)));
        list.append(items);
      }

      updateCollapseAllButton();
      updateViewToggle();

      if (!visible.length && !visibleRecommended.length) {
        const empty = document.createElement('p');
        empty.className = 'cp-empty';
        empty.textContent = busy ? '불러오는 중...' : !accountProfileId
          ? '목록을 다시 열어 주세요.' : profiles.length ? '검색 결과가 없습니다.' : '프로필이 없습니다.';
        list.append(empty);
      }

      filterCount.hidden = !selectedTags.length;
      filterCount.textContent = String(selectedTags.length);
    }

    function setStripMessage(strip, message) {
      const empty = document.createElement('span');
      empty.className = 'cp-strip-empty';
      empty.textContent = message;
      strip.replaceChildren(empty);
    }

    // 선택한 프로필이 쓰이는 작품과 태그를 보여준다.
    function renderMeta() {
      const account = folderAccount;
      const usedStories = account && selected?.id
        ? Object.values(account.stories)
          .filter((story) => story.profiles[selected.id])
          .sort((a, b) => b.profiles[selected.id] - a.profiles[selected.id] || a.name.localeCompare(b.name, 'ko'))
        : [];
      const tags = tagIndex.tagsOf(selected);

      storyStrip.scrollLeft = 0;
      tagStrip.scrollLeft = 0;

      if (!account) {
        setStripMessage(storyStrip, '폴더 갱신 전');
      } else if (!usedStories.length) {
        setStripMessage(storyStrip, '없음');
      } else {
        storyStrip.innerHTML = usedStories.map((story) => {
          return `<span class="cp-chip is-story">${escapeHtml(story.name || '이름 없는 작품')}<span>${story.profiles[selected.id]}</span></span>`;
        }).join('');
      }

      if (tags.length) {
        tagStrip.innerHTML = tags.map(chipMarkup).join('');
      } else {
        setStripMessage(tagStrip, '없음');
      }
    }

    function renderFilterMenu() {
      const { tags } = tagIndex;
      filterMenu.replaceChildren();

      if (!tags.length) {
        const empty = document.createElement('p');
        empty.className = 'cp-empty';
        empty.textContent = '2개 이상 프로필이 공유하는 태그가 없습니다.';
        filterMenu.append(empty);
        return;
      }

      if (viewState.selectedTags.size) {
        const clearButton = document.createElement('button');
        clearButton.type = 'button';
        clearButton.className = 'cp-clear';
        clearButton.textContent = '선택 해제';
        filterMenu.append(clearButton);
      }

      for (const [tag, count] of tags) {
        const option = document.createElement('label');
        option.innerHTML = `<input type="checkbox" value="${escapeHtml(tag)}"${viewState.selectedTags.has(tag) ? ' checked' : ''}>${chipMarkup(tag)}<span class="cp-tag-count">${count}</span>`;
        filterMenu.append(option);
      }
    }

    function renderAvatar() {
      if (formImageUrl) {
        const image = document.createElement('img');
        image.src = formImageUrl;
        image.alt = '';
        avatarView.replaceChildren(image);
      } else {
        avatarView.innerHTML = ICONS.person;
      }
      avatarView.disabled = !formImageUrl;
    }

    function render({ syncForm = true } = {}) {
      root.setAttribute('aria-busy', String(busy));
      renderList();
      if (syncForm) {
        // 다른 프로필로 바뀌면 열어 둔 사이트 업로드 화면을 닫는다.
        endImageSession();
        nameInput.value = selected?.name ?? '';
        informationInput.value = selected?.information ?? '';
        formImageUrl = selected?.imageUrl ?? '';
        updateInformationCount();
        renderMeta();
        renderAvatar();
      }
      folderToggle.setAttribute('aria-pressed', String(showFolders));
      addCount.textContent = `${profiles.length}/${MAX_CHAT_PROFILES}`;
      syncButton.disabled = sync.running || !accountProfileId;
      // 작품 상세에서 제작자 추천을 수정하면 사이트는 그 프로필로 새 대화를 시작하므로 여기서는 수정하지 않는다.
      const readOnly = !chatMode && Boolean(selected?.recommended);
      nameInput.disabled = busy || !selected || !accountProfileId || readOnly;
      informationInput.disabled = nameInput.disabled;
      avatarEditButton.disabled = nameInput.disabled;
      addButton.disabled = busy || !accountProfileId;
      saveButton.disabled = nameInput.disabled;
      useButton.disabled = busy || !selected?.id || selected.current;
    }

    // ── 폴더 보기·갱신 ──
    function startSyncIfMissing() {
      if (showFolders && accountProfileId && !folderAccount) {
        syncFolders(accountProfileId);
      }
    }

    function onSync(result) {
      if (!root.isConnected) {
        if (syncListener === onSync) syncListener = null;
        return;
      }
      syncButton.disabled = sync.running || !accountProfileId;
      if (sync.running) {
        setStatus(sync.total
          ? `폴더 갱신 중 ${sync.done}/${sync.total}`
          : '폴더 갱신 중: 대화 목록 확인');
      } else if (result?.error) {
        setStatus(`폴더 갱신 실패: ${result.error.message}`);
      } else if (result?.ok) {
        setStatus('폴더 정보를 갱신했습니다.');
        loadFolderAccount();
        renderList();
        renderMeta();
      }
    }

    syncListener = onSync;
    if (sync.running) onSync();

    syncButton.addEventListener('click', () => {
      if (accountProfileId) syncFolders(accountProfileId);
    });

    // ── 사이드바 열기·닫기: 편집 영역을 넓히기 위한 설정으로 영구 저장 ──
    function applySidebarVisibility() {
      const label = hideSidebar ? '사이드바 열기' : '사이드바 닫기';
      root.classList.toggle('is-sidebar-hidden', hideSidebar);
      sidebarButton.setAttribute('aria-pressed', String(!hideSidebar));
      sidebarButton.title = label;
      sidebarButton.setAttribute('aria-label', label);
    }

    applySidebarVisibility();
    sidebarButton.addEventListener('click', () => {
      hideSidebar = !hideSidebar;
      updateStore((store) => {
        store.hideSidebar = hideSidebar;
      });
      applySidebarVisibility();
    });

    folderToggle.addEventListener('click', () => {
      showFolders = !showFolders;
      updateStore((store) => {
        store.showFolders = showFolders;
      });
      folderToggle.setAttribute('aria-pressed', String(showFolders));
      renderList();
      startSyncIfMissing();
    });

    // ── 검색·필터·정렬 ──
    // 모바일 검색: 아이콘을 누르면 입력창을 펼치고, 포커스를 잃으면 접는다. 검색어가 있으면 아이콘을 강조한다.
    function updateSearchToggle() {
      searchToggle.setAttribute('aria-pressed', String(Boolean(searchInput.value)));
    }

    searchToggle.addEventListener('click', () => {
      toolbar.classList.add('is-searching');
      searchInput.focus();
    });
    searchInput.addEventListener('blur', () => {
      toolbar.classList.remove('is-searching');
      updateSearchToggle();
    });
    searchInput.addEventListener('input', () => {
      renderList();
      updateSearchToggle();
    });

    const popovers = [[filterButton, filterMenu], [sortButton, sortMenu], [avatarEditButton, imageMenu]];

    function closePopovers() {
      popovers.forEach(([button, menu]) => {
        menu.hidden = true;
        button.setAttribute('aria-expanded', 'false');
      });
    }

    function togglePopover(button, menu) {
      const opening = menu.hidden;
      closePopovers();
      if (!opening) return;
      if (menu === filterMenu) renderFilterMenu();
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
    }

    function updateSortMenu() {
      const option = SORT_OPTIONS.find((item) => item.value === viewState.sortMode);
      sortButton.title = `정렬: ${option.label}`;
      sortMenu.querySelectorAll('[data-sort]').forEach((item) => {
        item.setAttribute('aria-pressed', String(item.dataset.sort === viewState.sortMode));
      });
    }

    updateSortMenu();
    filterButton.addEventListener('click', () => togglePopover(filterButton, filterMenu));
    sortButton.addEventListener('click', () => togglePopover(sortButton, sortMenu));

    filterMenu.addEventListener('change', (event) => {
      const tag = event.target.value;
      if (event.target.checked) {
        viewState.selectedTags.add(tag);
      } else {
        viewState.selectedTags.delete(tag);
      }
      renderList();
    });

    filterMenu.addEventListener('click', (event) => {
      if (!event.target.closest('.cp-clear')) return;
      viewState.selectedTags.clear();
      renderFilterMenu();
      renderList();
    });

    sortMenu.addEventListener('click', (event) => {
      const button = event.target.closest('[data-sort]');
      if (!button) return;
      viewState.sortMode = button.dataset.sort;
      updateSortMenu();
      closePopovers();
      sortButton.focus();
      renderList();
    });

    root.addEventListener('keydown', (event) => {
      const open = popovers.find(([, menu]) => !menu.hidden);
      if (event.key === 'Escape' && open) {
        event.preventDefault();
        event.stopPropagation();
        closePopovers();
        open[0].focus();
      }
    });

    root.addEventListener('click', (event) => {
      if (!event.target.closest('.cp-toolbar, .cp-avatar')) closePopovers();
    });

    // ── 프로필 이미지: 폭을 이름·작품·태그 묶음 높이에 맞추고, 변경은 적용을 눌러야 저장 ──
    new ResizeObserver(() => {
      avatar.style.width = `${headFields.offsetHeight}px`;
    }).observe(headFields);

    avatarEditButton.addEventListener('click', () => togglePopover(avatarEditButton, imageMenu));

    imageMenu.addEventListener('click', (event) => {
      const action = event.target.closest('[data-image]')?.dataset.image;
      if (!action) return;
      closePopovers();
      if (action === 'upload') {
        startImageUpload();
      } else {
        formImageUrl = '';
        renderAvatar();
        setStatus('기본 이미지로 바꿨습니다. 적용을 누르면 저장됩니다.');
      }
    });

    // 이미지 업로드는 사이트 기능을 그대로 쓴다. 사이트 수정·추가 화면을 숨긴 채 열고 그 파일 입력을 누르면,
    // 형식·용량 검사와 위치 맞춤 창, 업로드를 사이트가 처리한다. 이미지가 바뀌면 그 주소만 가져온 뒤 취소로 닫는다.
    let imageSession = null;

    function endImageSession() {
      if (!imageSession) return;
      imageSession.disconnect();
      imageSession = null;
      const form = findNativeForm(container);
      [...(form?.querySelectorAll('button') ?? [])].find((button) => button.textContent.trim() === '취소')?.click();
    }

    // ── 숨긴 사이트 목록 조작 ──
    // 편집기 밖의 사이트 요소만 찾는다(작품 상세는 편집기가 사이트 래퍼 안에 있다).
    function queryNative(selector) {
      return [...container.querySelectorAll(selector)].filter((element) => !root.contains(element));
    }

    // 사이트 목록에서 프로필 ID로 항목을 찾는다. 확장이 방금 추가한 프로필은 사이트가 다시 불러오기 전까지 없다.
    function findNativeItem(profile) {
      return profile.id ? queryNative('li').find((item) => nativeProfileId(item) === profile.id) ?? null : null;
    }

    const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

    // 대화방은 선택한 프로필의 수정 화면을 쓰고, 사이트 목록에 없는 새 프로필과 작품 상세는 추가 화면을 쓴다.
    // (작품 상세의 수정 화면은 '이 프로필로 플레이하기' 화면이라 취소로 목록에 돌아올 수 없다.)
    async function openNativeForm() {
      const menuButton = chatMode ? findNativeItem(selected)?.querySelector('button[aria-haspopup="menu"]') : null;
      if (menuButton) {
        // 사이트 메뉴는 pointerdown으로 열린다.
        menuButton.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' }));
        await nextFrame();
        queryNative('[role="menuitem"]').find((item) => item.textContent.trim() === '수정')?.click();
      } else {
        queryNative('button').find((button) => button.textContent.trim() === '프로필 추가' && !button.disabled)?.click();
      }
      // 사이트 화면은 다음 프레임 전에 바뀐다.
      await nextFrame();
      return findNativeForm(container);
    }

    function nativeFormImageUrl(form) {
      return form.querySelector('button[aria-label="프로필 이미지 변경"] img')?.getAttribute('src') ?? '';
    }

    async function startImageUpload() {
      endImageSession();
      const form = await openNativeForm();
      const fileInput = form?.querySelector('input[type="file"]');
      if (!fileInput) {
        setStatus(chatMode
          ? '사이트의 이미지 업로드 화면을 열지 못했습니다. 팝업을 다시 열어 주세요.'
          : '작품 상세에서는 사이트의 프로필 추가 화면으로 이미지를 올리는데, 최대 개수라 열 수 없습니다.');
        return;
      }

      const initialImageUrl = nativeFormImageUrl(form);
      imageSession = new MutationObserver(() => {
        const imageButton = form.querySelector('button[aria-label="프로필 이미지 변경"]');
        const imageUrl = nativeFormImageUrl(form);
        if (!imageButton || imageButton.disabled || !imageUrl || imageUrl === initialImageUrl) return;
        endImageSession();
        formImageUrl = imageUrl;
        renderAvatar();
        setStatus('이미지를 올렸습니다. 적용을 누르면 저장됩니다.');
      });
      imageSession.observe(form, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'disabled'] });
      fileInput.addEventListener('cancel', endImageSession, { once: true });
      fileInput.click();
    }

    avatarView.addEventListener('click', () => {
      if (!formImageUrl) return;
      zoomImage.src = formImageUrl;
      zoom.hidden = false;
    });

    zoom.addEventListener('click', () => {
      zoom.hidden = true;
    });

    // 작품 상세: 사이트는 선택을 메모리에만 들고 있어, 숨긴 사이트 목록의 선택 표시로 현재 프로필을 안다.
    function waitForNative(check) {
      return new Promise((resolve) => {
        if (check()) return resolve();
        const observer = new MutationObserver(() => {
          if (!check()) return;
          observer.disconnect();
          clearTimeout(timer);
          resolve();
        });
        const timer = setTimeout(() => {
          observer.disconnect();
          resolve();
        }, NATIVE_WAIT_MS);
        observer.observe(container, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-pressed'] });
      });
    }

    async function readNativeCurrentId() {
      const findPressed = () => queryNative('li > button[aria-pressed="true"]')[0]?.closest('li');
      // 사이트 목록은 따로 불러오므로 그려질 때까지 잠시 기다린다.
      await waitForNative(findPressed);
      const item = findPressed();
      return item ? nativeProfileId(item) : null;
    }

    // API 응답으로 목록을 교체하고 선택 항목만 이어받는다.
    async function refresh({ preserveSelection = false } = {}) {
      const previousId = preserveSelection ? selected?.id : null;
      const previousName = preserveSelection ? selected?.name : null;
      const previousRecommended = Boolean(selected?.recommended);
      const state = await loadProfileState(chatMode);
      if (!root.isConnected || dialog.dataset.state === 'closed' || dialog.hidden) return;

      accountProfileId = state.profileId;
      profiles = state.profiles;
      recommended = state.recommended;
      currentChat = state.currentChat;
      if (chatMode) {
        currentProfileId = currentChat.profileId;
      } else if (!currentProfileId) {
        currentProfileId = await readNativeCurrentId();
        if (!root.isConnected) return;
      }
      [...recommended.profiles, ...profiles].forEach((profile) => {
        profile.current = profile.id === currentProfileId;
      });
      tagIndex = buildTagIndex(profiles);
      // 내용 수정으로 더 이상 공유되지 않는 태그는 필터 선택에서 뺀다.
      viewState.selectedTags.forEach((tag) => {
        if (!tagIndex.has(tag)) viewState.selectedTags.delete(tag);
      });
      loadFolderAccount();
      // 제작자 추천을 수정하면 대화별 복사본이 새 ID로 생길 수 있어 같은 종류 안에서 이름으로도 찾는다.
      const all = [...recommended.profiles, ...profiles];
      selected = all.find((profile) => profile.id === previousId)
        ?? all.find((profile) => profile.name === previousName && Boolean(profile.recommended) === previousRecommended)
        ?? all.find((profile) => profile.current)
        ?? profiles[0]
        ?? all[0]
        ?? null;

      render();
    }

    // ── 추가·사용·저장·삭제 동작 ──
    addButton.addEventListener('click', () => {
      selected = {
        id: null,
        name: '',
        information: '',
        current: false,
        isNew: true,
      };

      render();
      nameInput.focus();
      setStatus('새 프로필을 입력한 뒤 적용을 누르세요.');
    });

    useButton.addEventListener('click', async () => {
      if (!selected?.id) return;

      if (!chatMode) {
        // 작품 상세는 사이트 선택 기능을 그대로 쓴다. 사이트는 선택을 팝업이 닫힐 때만 반영하므로,
        // 대화방과 같이 팝업이 열린 채로 남도록 닫힌 뒤 같은 버튼으로 다시 연다.
        // 확정된 대화가 아니므로 폴더 카운트는 건드리지 않는다.
        endImageSession();
        const profile = selected;
        const findSelectButton = () => findNativeItem(profile)?.querySelector(':scope > button[aria-pressed]');
        if (!findSelectButton()) {
          // 사이트 목록은 팝업을 열 때 불러오고, 이후에는 창 포커스 때만 다시 불러온다(5초에 한 번).
          // 확장이 방금 추가한 프로필은 같은 신호를 보내 사이트 목록에 불러온다.
          setStatus('사이트 목록을 갱신하는 중...');
          window.dispatchEvent(new Event('focus'));
          await waitForNative(findSelectButton);
          if (!root.isConnected) return;
        }
        const selectButton = findSelectButton();
        if (!selectButton) {
          setStatus('사이트 목록을 아직 갱신하지 못했습니다. 잠시 후 다시 눌러 주세요.');
          return;
        }
        reopen.request('현재 프로필을 변경했습니다.');
        selectButton.click();
        return;
      }

      const chatId = getChatId();
      if (!chatId) {
        setStatus('대화 ID를 찾지 못했습니다.');
        return;
      }

      const nextProfileId = selected.id;
      const previousChat = currentChat;
      setBusy(true);
      setStatus('프로필을 변경하는 중...');

      try {
        // 제작자 추천은 이 대화에 복사본이 없을 때만 원본 ID로 지정한다(사이트와 동일).
        const body = selected.recommended && !recommended.isCopied
          ? { recommendedChatProfile: { id: nextProfileId } }
          : { chatProfileId: nextProfileId };
        await chatRequest('PATCH', `/v3/chats/${chatId}`, body);
        updateStore((store) => {
          const account = store.accounts[accountProfileId];
          if (!account || !previousChat?.story.id) return;
          if (previousChat.profileId) {
            changeProfileCount(account, previousChat.story, previousChat.profileId, -1);
          }
          changeProfileCount(account, previousChat.story, nextProfileId, 1);
        });
        await refresh();
        setStatus('현재 프로필을 변경했습니다.');
      } catch (error) {
        console.error('[대화 프로필 편집기] 프로필 변경 실패', error);
        setStatus(`프로필 변경 실패: ${error.message}`);
      } finally {
        setBusy(false);
      }
    });

    saveButton.addEventListener('click', async () => {
      const name = nameInput.value.trim();
      const information = informationInput.value;

      if (!name) {
        setStatus('이름을 입력해 주세요.');
        return;
      }

      if (!accountProfileId) {
        setStatus('계정 프로필 ID가 없습니다. 목록을 다시 열어 주세요.');
        return;
      }

      setBusy(true);
      setStatus('저장 중...');

      try {
        const payload = { name, information };

        if (selected?.recommended) {
          // 제작자 추천 수정은 이 대화의 복사본에 저장된다. 이미지는 바뀐 경우에만 보낸다(사이트와 동일).
          const chatId = getChatId();
          if (!chatId) {
            throw new Error('대화 ID를 찾지 못했습니다.');
          }
          if (formImageUrl !== selected.imageUrl) payload.imageUrl = formImageUrl || null;
          await chatRequest('PATCH', `/v3/chats/${chatId}`, { recommendedChatProfile: payload });
        } else if (selected?.isNew) {
          if (formImageUrl) payload.imageUrl = formImageUrl;
          await profileRequest(
            'POST',
            `/profiles/${accountProfileId}/chat-profiles`,
            payload,
          );
        } else if (selected?.id) {
          payload.imageUrl = formImageUrl || null;
          await profileRequest(
            'PATCH',
            `/profiles/${accountProfileId}/chat-profiles/${selected.id}`,
            payload,
          );
        } else {
          throw new Error('수정할 프로필 ID를 찾지 못했습니다.');
        }

        selected = { ...selected, name, information };
        await refresh({ preserveSelection: true });
        setStatus('프로필 정보를 저장했습니다.');
      } catch (error) {
        console.error('[대화 프로필 편집기] 저장 실패', error);
        setStatus(`저장 실패: ${error.message}`);
      } finally {
        setBusy(false);
      }
    });

    async function deleteProfile(profile) {
      if (busy || !profile?.id || profile.current || !accountProfileId) return;
      if (!confirm(`'${profile.name}' 프로필을 삭제할까요?`)) return;

      setBusy(true);
      setStatus('삭제 중...');

      try {
        await profileRequest(
          'DELETE',
          `/profiles/${accountProfileId}/chat-profiles/${profile.id}`,
        );
        updateStore((store) => {
          const account = store.accounts[accountProfileId];
          if (!account) return;
          for (const [storyId, story] of Object.entries(account.stories)) {
            delete story.profiles[profile.id];
            if (!Object.keys(story.profiles).length) delete account.stories[storyId];
          }
        });
        await refresh();
        setStatus('프로필을 삭제했습니다.');
      } catch (error) {
        console.error('[대화 프로필 편집기] 삭제 실패', error);
        setStatus(`삭제 실패: ${error.message}`);
      } finally {
        setBusy(false);
      }
    }

    render();

    try {
      await refresh();
      setStatus(reopen.status ?? '현재 적용 중인 프로필을 선택했습니다.');
      startSyncIfMissing();
    } catch (error) {
      console.error('[대화 프로필 편집기] 불러오기 실패', error);
      setStatus(`프로필 불러오기 실패: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  // ── 팝업 배치: PC는 가로 폭만 제한하고 세로는 기존 비율 유지, 모바일은 표시 영역에 작은 여백을 둔 팝업 ──
  function updateDialogInset(dialog) {
    const viewport = window.visualViewport;
    const viewTop = viewport?.offsetTop ?? 0;
    const viewHeight = viewport?.height ?? window.innerHeight;
    const viewLeft = viewport?.offsetLeft ?? 0;
    const viewWidth = viewport?.width ?? document.documentElement.clientWidth;
    const isMobile = window.matchMedia('(max-width: 47.5rem)').matches;
    const rootFontSize = parseFloat(getComputedStyle(document.documentElement).fontSize);
    let geometry;

    if (isMobile) {
      const margin = MOBILE_DIALOG_MARGIN_REM * rootFontSize;
      geometry = {
        '--cp-dialog-top': viewTop + margin,
        '--cp-dialog-left': viewLeft + margin,
        '--cp-dialog-width': Math.max(0, viewWidth - margin * 2),
        '--cp-dialog-height': Math.max(0, viewHeight - margin * 2),
      };
    } else {
      const siteTop = dialog.closest('main')?.getBoundingClientRect().top ?? 0;
      const contentTop = Math.max(viewTop, Math.min(Math.max(0, siteTop), viewTop + viewHeight));
      const contentHeight = Math.max(0, viewTop + viewHeight - contentTop);
      const width = Math.min(viewWidth * 0.94, DIALOG_MAX_WIDTH_REM * rootFontSize);
      const blockMargin = contentHeight * 0.02;
      geometry = {
        '--cp-dialog-top': contentTop + blockMargin,
        '--cp-dialog-left': viewLeft + (viewWidth - width) / 2,
        '--cp-dialog-width': Math.max(0, width),
        '--cp-dialog-height': Math.max(0, contentHeight - blockMargin * 2),
      };
    }

    // px는 직접적인 수치 명시 대신 브라우저가 측정한 CSS 좌표의 단위다.
    for (const [property, value] of Object.entries(geometry)) {
      dialog.style.setProperty(property, value + 'px');
    }
  }

  // ── 뒤로가기로 팝업 닫기: 열 때 같은 주소의 기록 항목을 하나 쌓고, 뒤로가기로 그 항목이 빠지면 닫기를 누른다 ──
  // 이 항목을 뺄 때 사이트 라우터(Next.js)가 같은 주소로 다시 이동하면 스토리 정보 팝업 등이 닫힌다.
  // 라우터는 확장보다 먼저 popstate를 받을 수 있어 이벤트를 막을 수 없으므로, 돌아갈 항목의 라우터 표시(__N)를
  // 잠시 꺼 라우터가 무시하게 하고 돌아온 뒤 되돌린다. (되돌리지 못해도 두 항목의 주소가 같아 이동에는 영향이 없다.)
  // none: 쌓은 항목 없음, pushed: 팝업이 열려 항목이 있음, leaving: 다른 방법으로 닫혀 항목을 빼는 중
  let historyEntry = 'none';
  let routerState = null;

  function pushHistoryEntry() {
    routerState = history.state;
    history.replaceState({ ...routerState, __N: false }, '');
    history.pushState({ ...routerState, cpProfileEditor: true }, '');
    historyEntry = 'pushed';
  }

  // 팝업이 열린 채 다른 페이지로 이동했다면 맨 위가 이 항목이 아니므로 빼지 않는다.
  function leaveHistoryEntry() {
    if (historyEntry !== 'pushed') return;
    if (history.state?.cpProfileEditor) {
      historyEntry = 'leaving';
      history.back();
    } else {
      historyEntry = 'none';
      routerState = null;
    }
  }

  window.addEventListener('popstate', () => {
    if (historyEntry === 'none') return;
    history.replaceState(routerState, '');
    routerState = null;
    const closeByBack = historyEntry === 'pushed';
    historyEntry = 'none';
    if (!closeByBack) return;
    const dialog = findProfileDialog();
    if (dialog?.dataset.state === 'open') dialog.querySelector('button[aria-label="닫기"]')?.click();
  }, true);

  // ── 팝업 생명주기: 열린 팝업에 편집기를 붙이고, 닫힌 팝업은 사이트가 치울 때까지 그대로 둔다 ──
  function initialize() {
    installStyle();

    // 작품 상세 팝업을 연 사이트 버튼을 알기 위해 마지막으로 누른 버튼을 기억한다.
    let lastClickedButton = null;
    document.addEventListener('click', (event) => {
      lastClickedButton = event.target.closest?.('button') ?? null;
    }, true);

    // 작품 상세에서 '이 프로필 사용' 뒤 사이트가 닫은 팝업을 다시 열 정보 { button, status, clicked }.
    // 다시 여는 동안은 같은 팝업이 이어지는 것으로 보고 뒤로가기 기록 항목을 유지한다.
    let pendingReopen = null;

    function syncDialog() {
      countNewChat();
      const dialog = findProfileDialog();
      if (!dialog) {
        if (!pendingReopen) leaveHistoryEntry();
        return;
      }
      if (dialog.dataset.state === 'closed' || dialog.hidden) {
        if (pendingReopen && !pendingReopen.clicked) {
          pendingReopen.clicked = true;
          if (pendingReopen.button.isConnected) pendingReopen.button.click(); else pendingReopen = null;
        }
        if (!pendingReopen) leaveHistoryEntry();
        return;
      }
      // 대화방과 작품 상세('기본 설정')에서만 편집기를 붙이고, 그 밖의 같은 제목 팝업은 사이트 화면을 그대로 둔다.
      if (!getChatId() && !getDetailStoryId()) return;
      // 사이트가 기존 목록을 다시 그릴 수 있어 숨김은 매번 확인한다.
      // 위치 계산은 레이아웃을 강제하므로 처음 열 때와 화면 크기 변경 때만 한다.
      hideNativeProfileList(dialog);
      // 작품 상세 팝업은 내용을 늦게 불러오므로 사이트 목록(검색창)이 그려진 뒤에 붙인다.
      if (!dialog.querySelector('#cp-editor') && dialog.querySelector(SELECTORS.nativeSearch)) {
        updateDialogInset(dialog);
        const opener = lastClickedButton?.isConnected && !dialog.contains(lastClickedButton) ? lastClickedButton : null;
        enhanceDialog(dialog, {
          status: pendingReopen?.status ?? null,
          request(status) {
            if (opener) pendingReopen = { button: opener, status, clicked: false };
          },
        });
        pendingReopen = null;
        if (historyEntry === 'none') pushHistoryEntry();
      }
    }
    const observer = new MutationObserver(syncDialog);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-state', 'hidden'],
    });
    // 입력 중에는 데이터나 폼을 다시 그리지 않고 위치·높이만 갱신한다.
    function syncViewport() {
      const dialog = findProfileDialog();
      if (dialog?.querySelector('#cp-editor')) updateDialogInset(dialog);
    }
    window.addEventListener('resize', syncViewport);
    window.visualViewport?.addEventListener('resize', syncViewport);
    window.visualViewport?.addEventListener('scroll', syncViewport);
    syncDialog();
  }

  initialize();
})();
