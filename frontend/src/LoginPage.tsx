import { useRef, useState, type FormEvent } from "react";
import { api, type User } from "./api";
import { toErrorMessage } from "./errors";
import { fillEntries, type FillEntry } from "./fillEntries";
import type { SessionMeta } from "./sessionMeta";

const company = "瑞丽市源投珠宝有限公司";
const demo = import.meta.env.MODE === "demo";

function Signature() {
  return <div className="cg-signature">
    <span className="cg-mark" aria-hidden="true" />南诏工匠
  </div>;
}

function Footer() {
  return <footer className="cg-foot">
    <div>© {new Date().getFullYear()} {company}</div>
    {!demo && <div className="cg-filings">
      <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">滇ICP备2026026754号-1</a>
      <a href="https://beian.mps.gov.cn/#/query/webSearch?code=53310202533311" target="_blank" rel="noopener noreferrer">
        <img width="16" height="16" src="/filing-badge.png" alt="" />滇公网安备53310202533311号
      </a>
    </div>}
    <nav aria-label="网站信息"><a href="/privacy">隐私政策</a> · <a href="/about">使用说明</a></nav>
  </footer>;
}

type LoginProps = { preview: true } | {
  preview?: false;
  entry: FillEntry | null;
  onLogin: (user: User, extras?: SessionMeta) => void | Promise<void>;
};

export function LoginPage(props: LoginProps) {
  const entry = !props.preview && props.entry ? fillEntries[props.entry] : null;
  const [username, setUsername] = useState(props.preview ? "demo_cs" : "");
  const [password, setPassword] = useState(props.preview ? "demo-only" : "");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const help = useRef<HTMLDialogElement>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (props.preview) {
      window.location.assign("/?role=cs");
      return;
    }
    setPending(true);
    setError("");
    try {
      await api.loadCsrf();
      const data = await api.login(username, password);
      await props.onLogin(data.user, data);
    } catch (err) {
      setError(toErrorMessage(err, "登录失败"));
    } finally {
      setPending(false);
    }
  }

  return <div className="cg-portal">
    <div className="cg-stage">
      <section className="cg-intro">
        <Signature />
        <h1>翠管家</h1>
        <div className="cg-tagline">企业内部管理系统</div>
        <p>客户管理<span>·</span>订单管理<span>·</span>财务核算<span>·</span>经营分析</p>
      </section>
      <form className="cg-panel" aria-label="员工登录" onSubmit={submit} autoComplete={props.preview ? "off" : "on"}>
        <h2>{entry ? entry.title + " · 员工登录" : "员工登录"}</h2>
        <p>{props.preview ? "演示专用 · 虚构账号，无需输入真实密码" : entry?.description || "仅限授权员工，请使用公司分配的账号。"}</p>
        <label htmlFor="username">员工账号</label>
        <input id="username" name="username" placeholder="请输入员工账号" required readOnly={props.preview}
          autoComplete={props.preview ? "off" : "username"} autoCapitalize="none" spellCheck={false}
          value={username} onChange={e => setUsername(e.target.value)} />
        <label htmlFor="password">登录密码</label>
        <div className="cg-secret">
          <input id="password" name="password" placeholder="请输入登录密码" required readOnly={props.preview}
            type={visible ? "text" : "password"} autoComplete={props.preview ? "off" : "current-password"}
            value={password} onChange={e => setPassword(e.target.value)} />
          <button type="button" aria-label={visible ? "隐藏密码" : "显示密码"} onClick={() => setVisible(!visible)}>
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>
              {visible && <path d="M3 3L21 21"/>}
            </svg>
          </button>
        </div>
        {error && <div className="cg-error" role="alert">{error}</div>}
        <button className="cg-enter" type="submit" disabled={pending}>{pending ? "登录中…" : props.preview ? "进入演示工作台" : "登录工作台"}</button>
        <button className="cg-help" type="button" onClick={() => help.current?.showModal()}>忘记密码？联系管理员</button>
        <div className="cg-safe">
          <svg width="16" height="18" viewBox="0 0 16 18" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><path d="M8 1 15 4V8Q15 14 8 17Q1 14 1 8V4Z M5 9l2 2 4-5"/></svg>
          请勿输入微信账号、微信密码或银行卡密码
        </div>
      </form>
    </div>
    <Footer />
    <dialog ref={help} aria-labelledby="cg-reset" className="cg-panel cg-reset">
      <h2 id="cg-reset">忘记登录密码？</h2>
      <p>请联系所属部门主管或系统管理员重置密码。无需提供原密码或微信验证码。</p>
      <button className="cg-enter" type="button" onClick={() => help.current?.close()}>知道了</button>
    </dialog>
  </div>;
}

const privacySections = [
  ["账号与登录", "登录时使用公司分配的员工账号及密码进行身份验证。系统通过必要的会话 Cookie 保持登录状态。请勿使用微信密码或银行卡密码。"],
  ["业务信息与用途", "系统根据岗位处理员工身份与权限、客户联系方式、订单、付款凭证、发货及报销等信息，用于业务协作、财务核对和经营统计。仅录入工作所需资料，上传前请遮挡无关敏感信息。"],
  ["存储与访问", "业务记录及附件存放在公司管理的服务环境中，按账号和角色权限访问。退出登录会结束当前会话，已提交的业务记录仍会保留。"],
  ["查询、更正与反馈", "如需查询、更正、申请删除个人信息，或发现账号异常，请通过公司内部通讯录联系行政部门或系统管理员，由其核实身份并处理。"]
];
const aboutSections = [
  ["用途与范围", "南诏工匠使用翠管家进行客户管理、订单跟进、财务核算和经营分析。平台仅供授权员工使用，不开放公众注册。"],
  ["如何登录", "请向行政部门或所属主管领取员工账号，核对正式站域名为 nanzhaoarts.work 后输入员工账号和登录密码。如提示首次修改密码，请按页面指引操作。"],
  ["账号与安全", "如忘记密码或缺少岗位权限，请联系所属主管或系统管理员。使用共用设备时，操作完成后请从账号菜单退出登录。"]
];

export function PublicInfo({ privacy }: { privacy: boolean }) {
  return <div className="cg-portal">
    <article className="cg-info">
      <a href={demo ? "/login" : "/"}>‹ 返回登录页</a>
      <h1>{privacy ? "隐私政策" : "系统使用说明"}</h1>
      <p>翠管家由{company}运营。{demo && "当前为演示环境，请勿填写真实业务信息。"}</p>
      {(privacy ? privacySections : aboutSections).map(([title, text]) =>
        <section key={title}><h2>{title}</h2><p>{text}</p></section>)}
    </article>
    <Footer />
  </div>;
}
