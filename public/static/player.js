(function () {
  'use strict';
  var layers=[document.getElementById('a'),document.getElementById('b')], active=0, list=[], pending=null, current=null, timer, generation=0, anchor=0, base=0, full=document.getElementById('full'), hide;
  function tick(){return window.performance && performance.now ? performance.now() : Date.now();}
  function now(){return base+tick()-anchor;}
  function valid(p){return !p.until || p.until>now();}
  function visible(el,on){el.style.display=on?'block':'none';}
  function blank(){generation++;clearTimeout(timer);visible(layers[0],false);visible(layers[1],false);current=null;}
  function accept(feed){if(!feed || !Array.isArray(feed.items))return;anchor=tick();base=feed.time;pending=feed.items;if(!current || !valid(current)){blank();next();}}
  function next(){
    var old=current;
    if(pending!==null){list=pending;pending=null;}
    var start=0,i;
    for(i=0;old && i<list.length;i++){if(list[i].id===old.id){start=(i+1)%list.length;break;}}
    var token=++generation, attempts=0;
    function load(){
      if(token!==generation)return;
      while(attempts<list.length){
        var item=list[(start+attempts++)%list.length];
        if(!valid(item))continue;
        var img=new Image(), timeout=setTimeout(fail,4000), settled=false;
        function fail(){if(settled || token!==generation)return;settled=true;clearTimeout(timeout);load();}
        img.onerror=fail;
        img.onload=function(){
          if(settled || token!==generation)return;settled=true;clearTimeout(timeout);
          if(!valid(item)){load();return;}
          var prev=layers[active], el=layers[1-active], ms=item.transition==='cut' || !('transition' in el.style) || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)?0:item.transition_ms;
          if(old && !valid(old))visible(prev,false);
          active=1-active;current=item;el.src=item.url;el.style.zIndex=2;prev.style.zIndex=1;
          el.style.transition='none';el.style.opacity=ms && item.transition==='fade'?0:1;
          el.style.transform=ms && (item.transition==='left'||item.transition==='right')?'translateX('+(item.transition==='left'?'-':'')+'100%)':'none';
          visible(el,true);void el.offsetWidth;el.style.transition='transform '+ms+'ms ease,opacity '+ms+'ms ease';el.style.opacity=1;el.style.transform='none';
          setTimeout(function(){if(layers[active]!==prev)visible(prev,false);},Math.min(ms,old && old.until?Math.max(0,old.until-now()):ms));
          var upcoming=list[(start+attempts)%list.length];if(upcoming && valid(upcoming)){var preload=new Image();preload.src=upcoming.url;}
          timer=setTimeout(function(){if(!valid(item))blank();next();},Math.max(1,Math.min(item.seconds*1000,item.until?item.until-now():Infinity)));
        };img.src=item.url;return;
      }
      blank();timer=setTimeout(next,15000);
    }load();
  }
  function poll(){var xhr=new XMLHttpRequest();xhr.open('GET','/api/feed',true);xhr.timeout=8000;xhr.onload=function(){if(xhr.status===200){try{accept(JSON.parse(xhr.responseText));}catch(ignore){}}};xhr.send();}
  try{accept(JSON.parse(document.getElementById('feed').textContent));}catch(ignore){}
  setInterval(function(){if(current && !valid(current)){blank();next();}},200);
  poll();setInterval(poll,30000);
  function controls(){visible(full,true);clearTimeout(hide);hide=setTimeout(function(){visible(full,false);},3500);}
  document.onmousemove=controls;document.onkeydown=function(){controls();full.focus();};
  full.onclick=function(){var el=document.documentElement, fn=el.requestFullscreen||el.webkitRequestFullscreen||el.mozRequestFullScreen;try{var result=fn && fn.call(el);if(result && result.catch)result.catch(function(){});}catch(ignore){}controls();};controls();
}());
