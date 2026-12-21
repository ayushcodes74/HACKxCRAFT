import React, {useState} from 'react';
import groups from './navigation.json';

function Links({group}) {return <ul>{group.links.map(l=><li key={l.label}><a href={l.href}>{l.label}</a></li>)}</ul>}
function Group({group}) {return <section className="link-group"><h2>{group.title}</h2><Links group={group}/></section>}
function Brand(){return <div className="brand-row"><div className="brand"><a href="#" className="logo" style={{fontWeight:800,fontSize:'1.25rem',color:'#fff',textDecoration:'none'}}>Arogya</a><div><p>Arogya · HackXCraft Healthcare Navigator © 2026</p></div></div></div>}
export default function App(){const [open,setOpen]=useState(null);return <footer id="main-footer"><div className="container"><nav className="desktop-nav" aria-label="Footer"><Group group={groups[0]}/><Group group={groups[1]}/><Group group={groups[2]}/><Group group={groups[3]}/><div className="double"><Group group={groups[4]}/><Group group={groups[5]}/></div><Group group={groups[6]}/></nav><nav className="mobile-nav" aria-label="Footer">{groups.map((g,i)=><div className="accordion" key={g.title}><button aria-expanded={open===i} aria-controls={'footer-group-'+i} onClick={()=>setOpen(open===i?null:i)}>{g.title}<span className={open===i?'chevron expanded':'chevron'}/></button>{open===i&&<div id={'footer-group-'+i}><Links group={g}/></div>}</div>)}</nav><Brand/></div></footer>}
