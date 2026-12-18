import { useMemo, useState } from 'react';
import { copyText } from '../../lib/clipboard';
import {
  MCP_TOKEN_PLACEHOLDER,
  claudeMcpAddCommand,
  maskToken,
  resolveMcpSetupGuide,
  serverStartCommand,
} from '../../lib/mcpSetup';

function CommandBlock({ label, display, copy, onCopied }: { label: string; display: string; copy: string; onCopied: (copied: boolean) => void }) {
  return (
    <div className="settings-field">
      <span>{label}</span>
      <code className="settings-command" aria-label={label}>{display}</code>
      <button type="button" className="secondary-action settings-copy" onClick={() => void copyText(copy).then(onCopied)}>
        {label}をコピー
      </button>
    </div>
  );
}

export function McpSetupSection() {
  const guide = useMemo(() => resolveMcpSetupGuide(), []);
  const [status, setStatus] = useState('');
  const onCopied = (copied: boolean) => setStatus(copied ? 'コピーしました。' : 'コピーできませんでした。表示されたコマンドを選択してコピーしてください。');

  return (
    <section className="settings-section" aria-labelledby="settings-mcp-title">
      <h3 id="settings-mcp-title">MCP接続</h3>
      <p className="settings-note">
        Claude Code などの AI エージェントを MCP で接続すると、エージェントがマップを読み、検証済みのノードや問いを書き込めます。
      </p>
      {guide.mode === 'desktop' ? (
        <>
          <div className="settings-field">
            <span>エンドポイント</span>
            <code className="settings-command">{guide.endpointUrl}</code>
          </div>
          <CommandBlock
            label="Claude Code の登録コマンド"
            display={claudeMcpAddCommand(guide.endpointUrl, maskToken(guide.token))}
            copy={claudeMcpAddCommand(guide.endpointUrl, guide.token)}
            onCopied={onCopied}
          />
          <p className="settings-note">
            ターミナルで実行し、<code>claude mcp list</code> で mybrain が表示されれば接続できています。トークンはコピー時にだけ含まれます。MYBRAIN_MCP_TOKEN を指定せずに起動した場合、トークンは起動のたびに変わるため、再起動後は登録し直してください。
          </p>
        </>
      ) : null}
      {guide.mode === 'desktop-unavailable' ? (
        <p className="settings-note">
          {guide.reason === 'startup-error'
            ? 'ローカルAPIが起動していないため、MCPは使えません。アプリを再起動してください。'
            : 'MCPは無効になっています。MYBRAIN_MCP_ENABLED=false を外してアプリを再起動すると有効になります。'}
        </p>
      ) : null}
      {guide.mode === 'server' ? (
        <>
          <p className="settings-note">
            ブラウザ版では、ローカルAPIを MCP 有効で起動してから登録します。{MCP_TOKEN_PLACEHOLDER} は両方のコマンドで同じ任意の文字列に置き換えてください。
          </p>
          <CommandBlock label="ローカルAPIの起動コマンド" display={serverStartCommand(MCP_TOKEN_PLACEHOLDER)} copy={serverStartCommand(MCP_TOKEN_PLACEHOLDER)} onCopied={onCopied} />
          <CommandBlock
            label="Claude Code の登録コマンド"
            display={claudeMcpAddCommand(guide.endpointUrl, MCP_TOKEN_PLACEHOLDER)}
            copy={claudeMcpAddCommand(guide.endpointUrl, MCP_TOKEN_PLACEHOLDER)}
            onCopied={onCopied}
          />
        </>
      ) : null}
      <p className="settings-note" role="status">{status}</p>
    </section>
  );
}
