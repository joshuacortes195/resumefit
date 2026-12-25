// the landing page's entrance: the blueprint draws itself. the moves are all in globals.css under data-entrance, this only starts and stops them.
// the words are there from the first frame and never wait for it. on a wide screen the drawing is made beside them, on a phone it lies flat on the table
// under them and tips up into its place. it runs before the page is drawn, so there is never a flash of the finished drawing first

// where it remembers that this browser session has seen it
export const ENTRANCE_KEY = "rf-drawn";
// when it's over no matter what, a touch after the last move in globals.css
export const ENTRANCE_MS = 2250;
// the same two for the dashboard. someone signed in never sees the landing page, "/" sends them straight there
export const WAY_IN_KEY = "rf-in";
export const WAY_IN_MS = 2150;

// a plain script because it has to run before react is there. "on" plays it, "in" plays the one on the dashboard, "done" is the finished drawing, standing still
export const ENTRANCE_SCRIPT = `(function(){
var w=window,d=document,h=d.documentElement,l=location,seen,inside=l.pathname==="/dashboard",key=inside?"${WAY_IN_KEY}":"${ENTRANCE_KEY}";
if(l.pathname!=="/"&&!inside)return;
try{seen=sessionStorage.getItem(key);sessionStorage.setItem(key,"1")}catch(e){return}
if(l.search||l.hash||d.visibilityState==="hidden"||matchMedia("(prefers-reduced-motion: reduce)").matches)return;
if(seen){h.dataset.entrance="done";return}
var off=[],frame,timer,last=0,slow=0,began=performance.now();
function on(t,name,fn){t.addEventListener(name,fn,{capture:true,passive:name!=="click"});off.push(function(){t.removeEventListener(name,fn,{capture:true})})}
function clean(){h.style.removeProperty("--sheet-from");h.style.removeProperty("--sheet-tilt")}
function end(){
if(h.dataset.entrance!=="on"&&h.dataset.entrance!=="in")return;
h.dataset.entrance="done";clean();
clearTimeout(timer);cancelAnimationFrame(frame);
off.forEach(function(fn){fn()});off=[]}
function hold(e){
var el=e.target&&e.target.closest&&(inside?e.target:e.target.closest("a[href],button")),seeThrough=1,at=el;
if(!el)return;
for(;at;at=at.parentElement)seeThrough*=+getComputedStyle(at).opacity;
var hidden=inside||seeThrough<.6;
function click(c){if(hidden){c.preventDefault();c.stopImmediatePropagation()}}
function up(u){
if(!hidden&&Math.hypot(u.clientX-e.clientX,u.clientY-e.clientY)<12&&!el.contains(d.elementFromPoint(u.clientX,u.clientY)))el.click();
setTimeout(clear,80)}
function clear(){w.removeEventListener("click",click,true);w.removeEventListener("pointerup",up,true);w.removeEventListener("pointercancel",clear,true)}
w.addEventListener("click",click,true);w.addEventListener("pointerup",up,true);w.addEventListener("pointercancel",clear,true)}
function tick(now){
var s=d.querySelector("[data-sheet]");
if(s&&!h.style.getPropertyValue("--sheet-from")){
var x=0,y=0,n=s;for(;n;n=n.offsetParent){x+=n.offsetLeft;y+=n.offsetTop}
var W=s.offsetWidth,H=s.offsetHeight,vw=h.clientWidth,vh=w.innerHeight,beside=x>vw*.35;
var from;
if(beside)from="translate(1.5vw,"+(vh/2-y-H/2)+"px) scale("+Math.min(vh*1.04/H,1.16)+")";
else{var words=y-s.offsetTop+s.previousElementSibling.offsetTop+s.previousElementSibling.offsetHeight;
from="translateY("+(Math.max((words+vh)/2+20,words+120)-y-H/2)+"px)";h.style.setProperty("--sheet-tilt","62deg")}
h.style.setProperty("--sheet-from",from)}
if(now-began>500&&now-last>100&&++slow>(inside?5:2))return end();
last=now;frame=requestAnimationFrame(tick)}
try{
h.dataset.entrance=inside?"in":"on";
on(w,"pointerdown",function(e){hold(e);end()});
["keydown","wheel","touchmove","scroll","focusin"].forEach(function(name){on(w,name,end)});
on(w,"resize",clean);
on(d,"visibilitychange",function(){if(d.visibilityState==="hidden")end()});
timer=setTimeout(end,inside?${WAY_IN_MS}:${ENTRANCE_MS});
tick(began)}catch(e){end()}
})()`;
