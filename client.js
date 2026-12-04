window.__ModuleLoader__.load({
  id: '@local/qq-farm-code-capture',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const PANEL_ID = 'qq-farm-code-capture';

    function Icon() {
      return h(
        'svg',
        { viewBox: '0 0 36 36', width: 18, height: 18, 'aria-hidden': true, style: { display: 'block' } },
        h('path', { d: 'M16 31 V19', stroke: 'currentColor', strokeWidth: 2.6, strokeLinecap: 'round', fill: 'none' }),
        h('path', { d: 'M16 21 C9.5 21 6.5 16.5 6.5 11 C12 11 16 14.5 16 21 Z', fill: '#3fae63' }),
        h('path', { d: 'M16 17 C22.5 17 25.5 12.5 25.5 7 C20 7 16 10.5 16 17 Z', fill: '#2f8f4e' }),
        h('circle', { cx: 26.5, cy: 24.5, r: 3.4, fill: 'none', stroke: '#d99a1b', strokeWidth: 2.2 }),
        h('path', { d: 'M29 27 L33 31', stroke: '#d99a1b', strokeWidth: 2.2, strokeLinecap: 'round' }),
      );
    }

    const muted = { opacity: 0.68, fontSize: 13, lineHeight: 1.6 };
    const btnStyle = {
      padding: '9px 16px',
      borderRadius: 8,
      border: '1px solid color-mix(in srgb, currentColor 28%, transparent)',
      background: 'color-mix(in srgb, currentColor 8%, transparent)',
      color: 'inherit',
      font: 'inherit',
      cursor: 'pointer',
    };
    const codeStyle = {
      display: 'block',
      padding: '12px 14px',
      marginTop: 8,
      borderRadius: 8,
      border: '1px solid color-mix(in srgb, currentColor 20%, transparent)',
      background: 'color-mix(in srgb, currentColor 6%, transparent)',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontSize: 15,
      wordBreak: 'break-all',
      userSelect: 'all',
    };

    function Page() {
      const [status, setStatus] = React.useState('idle');
      const [result, setResult] = React.useState(null);
      const [error, setError] = React.useState('');

      async function run() {
        setStatus('capturing');
        setError('');
        setResult(null);
        try {
          const res = await fetch('/api/qq-farm-code-capture/run', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { accept: 'application/json' },
          });
          let data = null;
          try { data = await res.json(); } catch (e) { data = null; }
          if (!res.ok || !data || !data.ok) {
            throw new Error((data && data.error) || ('HTTP ' + res.status));
          }
          setResult(data);
          setStatus('done');
        } catch (e) {
          setError(String((e && e.message) || e));
          setStatus('error');
        }
      }

      const children = [
        h('h2', { key: 'title', style: { margin: '0 0 6px', fontSize: 20, fontWeight: 600 } }, 'QQ农场抓 Code'),
        h('p', { key: 'hint', style: { ...muted, margin: '0 0 16px' } },
          '先在电脑版 QQ 里把「QQ农场」彻底关掉再重新打开（最好退出 QQ 重登），并关闭 Reqable 等抓包工具。然后点下面的按钮，抓到后会显示 Code。'),
        h('div', { key: 'actions', style: { display: 'flex', gap: 10, alignItems: 'center' } },
          h('button', {
            onClick: run,
            disabled: status === 'capturing',
            style: { ...btnStyle, opacity: status === 'capturing' ? 0.6 : 1, cursor: status === 'capturing' ? 'default' : 'pointer' },
          }, status === 'capturing' ? '抓取中…请现在打开 QQ农场' : '开始抓取'),
          status === 'done' && result
            ? h('button', {
                onClick: () => { try { navigator.clipboard.writeText(result.code); } catch (e) {} },
                style: btnStyle,
              }, '复制 Code')
            : null,
        ),
      ];

      if (status === 'capturing') {
        children.push(h('p', { key: 'cap', style: { ...muted, marginTop: 14 } },
          '正在监听 gate-obt.nqf.qq.com 的登录握手…现在请在电脑 QQ 里重新打开 QQ农场。最多等待约 2 分钟。'));
      }
      if (status === 'error') {
        children.push(h('p', { key: 'err', style: { marginTop: 14, color: '#e5484d', fontSize: 13, lineHeight: 1.6 } }, '抓取失败：' + error));
      }
      if (status === 'done' && result) {
        children.push(h('div', { key: 'res', style: { marginTop: 16 } },
          h('div', { style: { fontSize: 13, ...muted } }, 'Code（点按钮复制，或手动选中）'),
          h('code', { style: codeStyle }, result.code),
          h('div', { style: { fontSize: 13, ...muted, marginTop: 10 } }, '版本：' + (result.ver || '未知')),
          result.gatewayUrl ? h('div', { style: { marginTop: 6 } },
            h('div', { style: { fontSize: 13, ...muted } }, '整条网关 URL（也可直接粘贴到 bot 手动填码）'),
            h('code', { style: codeStyle }, result.gatewayUrl),
          ) : null,
          h('p', { key: 'use', style: { ...muted, marginTop: 12 } },
            '把 Code 粘到 bot 面板的「添加账号 → 手动填码（QQ小程序）」。Code 几分钟内失效，请尽快使用。'),
        ));
      }

      return h('div', { style: { padding: '24px', maxWidth: 780, margin: '0 auto', color: 'inherit', font: 'inherit' } }, children);
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, Page));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 5,
          label: 'QQ农场抓Code',
        }, Icon));
      },
    };
  },
});
