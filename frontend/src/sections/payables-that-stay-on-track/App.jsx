import React,{useState,useRef,useEffect} from 'react';
const invoices=['https://assets.21st.dev/42nd/studio/23badcf90834044348a252193f9fc83488eeebe9dfa1c1f3be68b0d9bc894d85/assets/invoice5.png','https://assets.21st.dev/42nd/studio/23badcf90834044348a252193f9fc83488eeebe9dfa1c1f3be68b0d9bc894d85/assets/invoice4.png','https://assets.21st.dev/42nd/studio/23badcf90834044348a252193f9fc83488eeebe9dfa1c1f3be68b0d9bc894d85/assets/invoice3.png','https://assets.21st.dev/42nd/studio/23badcf90834044348a252193f9fc83488eeebe9dfa1c1f3be68b0d9bc894d85/assets/invoice2.png','https://assets.21st.dev/42nd/studio/23badcf90834044348a252193f9fc83488eeebe9dfa1c1f3be68b0d9bc894d85/assets/invoice1.png'];
function Magnetic({children,className='',onActive=()=>{}}){const ref=useRef(),inner=useRef(),target=useRef([0,0,.8]),state=useRef([0,0,.8]),velocity=useRef([0,0,0]);const [active,setActive]=useState(false);useEffect(()=>{let frame,last=performance.now();function tick(now){let dt=Math.min((now-last)/1000,.03);last=now;for(let i=0;i<3;i++){velocity.current[i]+=(260*(target.current[i]-state.current[i])-20*velocity.current[i])/.9*dt;state.current[i]+=velocity.current[i]*dt;}inner.current.style.transform=`translate(${state.current[0]}px,${state.current[1]}px) scale(${state.current[2]})`;frame=requestAnimationFrame(tick)}frame=requestAnimationFrame(tick);return()=>cancelAnimationFrame(frame)},[]);function move(e){const r=ref.current.getBoundingClientRect(),x=(e.clientX-r.x-r.width/2)/(r.width/2),y=(e.clientY-r.y-r.height/2)/(r.height/2),d=Math.hypot(x,y)||1,m=Math.pow(Math.min(1,d),1.4)*30;target.current=[-x/d*m,-y/d*m,1]}return <div className={'magnetic '+className} ref={ref} onPointerEnter={e=>{setActive(true);onActive(true);move(e)}} onPointerMove={move} onPointerLeave={()=>{setActive(false);onActive(false);target.current=[0,0,.8]}}><div ref={inner} className={'magnetic-inner '+(active?'active':'')}>{typeof children==='function'?children(active):children}</div></div>}
function Heading({receivable}){return <div className="heading"><h2>{receivable?'Lab reports summarized in English or Hindi.':'Prescriptions & bills scanned locally.'}</h2><p>{receivable?'Flag abnormal markers, check health myths, and get a 3-bullet summary in seconds without leaving the app.':'Upload a prescription, lab report, or bill to extract medicines, compare Jan Aushadhi prices, and audit charges.'}</p><a href="#app/ocr">{receivable?'Summarize Lab Reports':'Open OCR Analyzer'} <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/></svg></a></div>}
function Upload(){return <Magnetic>{active=><div className={'upload '+(active?'scanning':'')}><div className="upload-content" key={String(active)}>{active?<><h3>Running RapidOCR</h3><p>Extracting medicines, test names, and line-item charges locally.</p><img className="scan-invoice" src="https://assets.21st.dev/42nd/studio/23badcf90834044348a252193f9fc83488eeebe9dfa1c1f3be68b0d9bc894d85/assets/invoice1.png" alt="Scanned document"/><div className="scan-line"/></>:<><h3>Upload a prescription, lab report, or bill</h3><p>Supports PNG, JPG, and WebP up to 5 MB<br/>Local RapidOCR runs on your FastAPI backend</p><div className="upload-button">Open OCR in Arogya</div></>}</div></div>}</Magnetic>}
const resting=[[-55,-10,-40],[-20,-30,-10],[-30,-10,-20],[30,-10,10],[0,0,-4]],fanned=[[-60,-15,-15],[40,-60,10],[-40,-60,-10],[60,-15,15],[0,-10,0]];
function Stack(){return <Magnetic>{active=><div className="invoice-stack">{invoices.map((src,i)=>{let [x,y,r]=(active?fanned:resting)[i];return <img key={src} src={src} alt="Invoice" style={{position:i===4?'relative':'absolute',transform:`translate(${x}%,${y}%) rotate(${r}deg)`}}/>})}<img className="grab" src="https://assets.21st.dev/42nd/studio/23badcf90834044348a252193f9fc83488eeebe9dfa1c1f3be68b0d9bc894d85/assets/cursor-grab.png" alt="Grabbing cursor" style={{transform:`translate(-30%,${active?10:30}%)`}}/></div>}</Magnetic>}
function NumberRoll({value}){return <div className="number">₹{value.toLocaleString('en-IN').split('').map((c,i)=>/[0-9]/.test(c)?<span className="digit" key={i}><span style={{transform:`translateY(-${Number(c)*10}%)`}}>{'0123456789'.split('').map(d=><span key={d}>{d}</span>)}</span></span>:<span key={i}>{c}</span>)}</div>}
function Stats(){return <Magnetic>{active=><div className={'stats '+(active?'spread':'')}>{['Chest X-Ray (Lab)','Ultrasound (Lab)','CBC Panel (Lab)'].map((label,i)=><div className={'stat stat-'+i} key={label}><b>{label}</b><NumberRoll value={(active?[300,850,290]:[550,1500,550])[i]}/><p>{active?'Lab price':'Hospital avg'}</p></div>)}</div>}</Magnetic>}
function Payment(){return <Magnetic>{active=><div className="payment"><div className="payment-content" key={String(active)}>{active?<><div><h3 className="complete">OCR &amp; Guard Complete</h3><p className="sent">Matched Jan Aushadhi &amp; lab benchmarks</p></div><div className="receipt-wrap"><div className="receipt"><h4>Audit summary</h4>{[['Prescription','Zerodol-P / Crocin'],['Jan Aushadhi','Paracetamol ₹6.56'],['Lab Check','LFT: Confirm fasting'],['Coverage','PM-JAY IPD Only'],['Language','EN / HI']].map(([k,v])=><div className="receipt-row" key={k}><span>{k}</span><span>{v}</span></div>)}</div></div><div className="payment-actions"><span>Open Workspace</span><span>Done</span></div></>:<><div className="payment-title"><h3>Lab &amp; Bill Guard Check</h3><div className="amount">₹300.00</div></div><div className="methods"><h4>Checks performed</h4>{[['Jan Aushadhi Match','Generic salt & Kendra distance'],['Imaging Savings','X-Ray, Ultrasound, MRI, CT'],['Myth & Bill Guard','Flag unsafe remedies & overcharges']].map(([label,desc],i)=><div className="method" key={label}><i className={i===0?'selected':''}/><div><b>{label}</b><p>{desc}</p></div></div>)}</div><div className="payment-actions"><span>Run in Arogya</span></div></>}</div></div>}</Magnetic>}
function ArogyaDashboardMockup({receivable}){
  const navItems=['Hospitals & Labs','Family & Plans','Cost & Coverage','Upload & Meds','Emergency'];
  const scanRows=[
    ['AIIMS Bhopal OPD','Paracetamol 500mg + Azithromycin','Matched'],
    ['Bansal Hospital','Knee Replacement Estimate','Audited'],
    ['Chirayu Lab','CBC + Lipid Profile Report','Summarized'],
    ['Jan Aushadhi','Generic Salt Match (₹6.56)','Saved 74%'],
  ];
  const labRows=[
    ['Hemoglobin (CBC)','11.2 g/dL','Low','₹290'],
    ['Chest X-Ray (PA)','Clear lung fields','Normal','₹300'],
    ['Ultrasound Abdomen','Mild fatty liver','Follow-up','₹850'],
    ['Fasting Blood Sugar','142 mg/dL','Elevated','₹120'],
    ['Lipid Profile','LDL 148 mg/dL','Borderline','₹450'],
  ];
  return (
    <div className="dashboard-image arogya-mock" aria-label={receivable?'Arogya Lab Report Summary':'Arogya OCR & Bill Scanner'}>
      <div className="mock-chrome">
        <div className="mock-dots"><span style={{background:'#ff5f57'}}/><span style={{background:'#febc2e'}}/><span style={{background:'#28c840'}}/></div>
        <div className="mock-url">{receivable?'https://arogya.in/lab-guard':'https://arogya.in/ocr-scanner'}</div>
      </div>
      <div className="mock-body">
        <aside className="mock-sidebar">
          <div className="mock-brand"><span>A</span><div><strong>Arogya</strong><small>BHOPAL CARE</small></div></div>
          <div className="mock-nav-group">WORKSPACE</div>
          {navItems.map((item,idx)=>{
            const isActive=receivable?idx===0:idx===3;
            return <div key={item} className={'mock-nav-item'+(isActive?' active':'')}>{item}</div>;
          })}
          <div className="mock-sidebar-foot">AI Health Chat · EN/HI</div>
        </aside>
        <div className="mock-main">
          <div className="mock-topbar">
            <span><strong>Arogya</strong> &nbsp;·&nbsp; {receivable?'Lab & Bill Guard':'Upload & Meds (RapidOCR)'}</span>
            <span className="mock-pill">Aarav Sharma · PM-JAY</span>
          </div>
          {receivable?(
            <>
              <div className="mock-title-sm">DIAGNOSTIC AUDIT</div>
              <h3>Lab Report &amp; Imaging Summary</h3>
              <div className="mock-table">
                <div className="mock-row mock-head"><span>TEST / MARKER</span><span>RESULT</span><span>FLAG</span><span>LAB BENCHMARK</span></div>
                {labRows.map(([t,r,f,b])=>(
                  <div className="mock-row" key={t}>
                    <span>{t}</span><span>{r}</span>
                    <span><em className={'mock-badge '+(f==='Normal'?'ok':f==='Elevated'||f==='Low'?'warn':'info')}>{f}</em></span>
                    <span>{b}</span>
                  </div>
                ))}
              </div>
            </>
          ):(
            <>
              <div className="mock-title-sm">LOCAL RAPIDOCR</div>
              <h3>Scan prescriptions, lab reports &amp; bills</h3>
              <div className="mock-actions-row">
                <div className="mock-action-card"><strong>Upload Rx / Bill</strong><small>PNG, JPG, WebP</small></div>
                <div className="mock-action-card"><strong>Jan Aushadhi Match</strong><small>Generic salt lookup</small></div>
                <div className="mock-action-card"><strong>Audit Overcharges</strong><small>Bhopal benchmarks</small></div>
              </div>
              <div className="mock-table">
                <div className="mock-row mock-head"><span>FACILITY / SOURCE</span><span>EXTRACTED ITEMS</span><span>STATUS</span></div>
                {scanRows.map(([src,items,st])=>(
                  <div className="mock-row mock-row-3" key={src}>
                    <span>{src}</span><span>{items}</span><span><em className="mock-badge ok">{st}</em></span>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
function Demo({receivable}){const [hover,setHover]=useState(null);return <div className="dashboard"><ArogyaDashboardMockup receivable={receivable}/>{(receivable?['stats','payment']:['upload','stack']).map(type=><div key={type} className={'overlay '+type+'-position '+(hover&&hover!==type?'dimmed':'')} onMouseEnter={()=>setHover(type)} onMouseLeave={()=>setHover(null)}>{type==='upload'?<Upload/>:type==='stack'?<Stack/>:type==='stats'?<Stats/>:<Payment/>}</div>)}</div>}
export default function App(){const root=useRef(),second=useRef();useEffect(()=>{function scroll(){const r=second.current.getBoundingClientRect();root.current.classList.toggle('green',r.top<=innerHeight/2)}scroll();window.addEventListener('scroll',scroll,{passive:true});return()=>window.removeEventListener('scroll',scroll)},[]);return <main id="reconstruction" ref={root}><div className="paper"/><section className="product"><Heading/><Demo/></section><section className="product" ref={second}><Heading receivable/><Demo receivable/></section></main>}
