// 试画专用。局部正脸朝下，绘制时转回游戏的 -Y；尾尖朝向局部 +Y。
const NPC_DRAGON_SKIN = (() => {
  const cell = CELL;
  const palettes = {
    '#ff5d73': ['#ff5d73','#ffabb0','#ff354d','#c51043','#720f39','#ff8591','#73102b'],
    '#ffcf5a': ['#ffcf5a','#ffe697','#ffa62b','#d85c13','#792225','#ffe099','#9f4012'],
    '#5ce08a': ['#5ce08a','#acfbb5','#17c975','#008563','#083747','#85ffc0','#046150']
  };
  const ink = '#250e27', cream = '#fff8d9';
  function draw(c, color, accent, alpha, size, painter) {
    // 活体 NPC 用红/黄/绿主题色；尸体与残影传入 rgb(...) 灰化色时，整套纹样同步保持灰色。
    const fallback = color && color.indexOf('rgb') === 0 ? [color,color,color,color,color,color,color] : palettes['#ff5d73'];
    const [main,hi,rich,shade,deep,edge,mark] = palettes[color] || fallback;
    c.save();
    c.globalAlpha = alpha;
    c.shadowColor = 'rgba(0,0,0,0)'; c.shadowBlur = c.shadowOffsetX = c.shadowOffsetY = 0;
    c.lineJoin = c.lineCap = 'round';
    c.scale(size / 100, size / 100);
    function stops(g, colors) {
      colors.forEach((v,i) => g.addColorStop(i/(colors.length-1), v)); return g;
    }
    const linear = (a,b,d,e,...cols) => stops(c.createLinearGradient(a,b,d,e),cols);
    const radial = (x,y,r,...cols) => stops(c.createRadialGradient(x,y,0,x,y,r),cols);
    function paint(fill,stroke,width) {
      if (fill) { c.closePath(); c.fillStyle=fill; c.fill(); }
      if (stroke) { c.lineWidth=width; c.strokeStyle=stroke; c.stroke(); }
    }
    function path(p,fill,stroke,width) {
      c.beginPath(); c.moveTo(p[0],p[1]);
      for (let i=2; i<p.length;) {
        if (p[i]==='C') {c.bezierCurveTo(p[i+1],p[i+2],p[i+3],p[i+4],p[i+5],p[i+6]);i+=7;}
        else if (p[i]==='Q') {c.quadraticCurveTo(p[i+1],p[i+2],p[i+3],p[i+4]);i+=5;}
        else {c.lineTo(p[i],p[i+1]);i+=2;}
      }
      paint(fill,stroke,width);
    }
    function oval(x,y,rx,ry,fill,angle=0,stroke,width) {
      c.beginPath(); c.ellipse(x,y,rx,ry,angle,0,Math.PI*2); paint(fill,stroke,width);
    }
    function mirror(f) { c.save();f();c.scale(-1,1);f();c.restore(); }
    painter({main,hi,rich,shade,deep,edge,mark,accent,linear,radial,path,oval,mirror});
    c.restore();
  }
  function head(c,size,color,accent,alpha,showMouth,shootFlash) {
    const fire = Math.max(0,Math.min(1,shootFlash||0));
    draw(c,color,accent,alpha,-size,({main,hi,rich,shade,deep,edge,mark,linear,radial,path:p,oval:o,mirror:both})=>{
      // 现版后脑双粉鳍：保持原先的高度和根部间距，鳍面加一条折线。
      both(()=>{
        p([37,-65,'Q',71,-86,85,-148,'Q',97,-116,90,-83,100,-93,'Q',97,-55,68,-42],
          linear(58,-145,85,-50,'#ffc9b0','#ff798b','#e8235f','#910f46'),ink,6);
        p([54,-76,'Q',80,-109,85,-140,'Q',88,-100,73,-78,88,-85,'Q',77,-69,68,-62], '#ffafaf');
        p([52,-72,'Q',75,-100,85,-136,'Q',81,-91,66,-69], '#fff3df');
      });
      o(0,0,98,98,radial(-24,-48,151,hi,main,rich,shade,deep),0,ink,7);
      o(0,0,94.5,94.5,null,0,edge,3.8);
      p([-89,-26,'C',-74,-89,10,-114,62,-65,'Q',6,-91,-32,-58,'Q',-68,-51,-89,-26],
        linear(-47,-93,-12,-39,'rgba(255,250,236,.60)','rgba(255,243,231,.02)'));
      o(-45,-68,16,5,'rgba(255,252,225,.72)',-0.46);
      o(-65,-54,4.5,3.1,'rgba(255,252,225,.75)',-0.62);
      // 额心一道倒焰，与每颗身珠的纹样同向。
      p([-24,-63,'Q',-12,-56,-8,-57,0,-79,8,-57,'Q',17,-59,24,-63,'Q',10,-45,0,-33,'Q',-10,-45,-24,-63],shade);
      p([0,-64,6,-53,0,-41,-6,-53],accent);
      both(()=>{
        // 暗红颧纹与外眼角相接，保持面颊的圆形轮廓。
        p([27,20,'Q',65,17,86,-11,'Q',85,13,66,26,81,21,'Q',74,38,51,44,42,35],mark);
        p([51,33,'Q',66,29,76,21,'Q',68,33,55,37],edge);
        // 上眼睑从鼻梁向两侧抬，瞳仁内收。游戏尺寸保留大块金色。
        p([3,7,'C',20,-18,50,-16,77,-42,'C',86,-6,74,24,39,29,'Q',15,31,3,7],ink);
        p([13,7,'Q',43,-5,71,-25,'C',69,9,39,32,13,7],
          linear(37,-13,49,19,'#ff9b17','#ffde34','#fffda7','#fffde2'));
        p([18,10,'Q',48,22,67,-12,'Q',52,27,26,16],cream);
        p([35,-3,'Q',37,-6,44,-8,'Q',47,5,36,17,'Q',31,10,35,-3], '#280e19');
        o(37,0,3.2,3.3,'#fffedd');
        p([2,3,'C',10,-25,40,-13,66,-48,63,-35,'Q',78,-38,84,-50,'C',84,-27,49,-15,31,-5,'Q',14,4,7,12],ink);
        p([13,-10,'Q',34,-16,52,-28,'Q',40,-15,13,-10],mark);
      });
      if (!showMouth) return;
      // 嘴角上挑，前牙露在下唇外。吐弹时下颌下移，眼睛和眉弓位置不动。
      const bottom=78+29*fire, corner=34+5*fire;
      p([-61,corner+3,'Q',-44,55+fire*4,0,48,'Q',43,54+fire*4,64,corner-3,
         'C',50,63+fire*27,28,bottom,0,bottom,'C',-32,bottom,-48,62+fire*25,-61,corner+3],
        linear(0,48,0,bottom,ink,'#400d28','#971537'),ink,6);
      p([-28,bottom-9-fire*4,'Q',1,bottom-23-fire*7,28,bottom-10-fire*4,'Q',2,bottom+5,-28,bottom-9-fire*4], '#ff5671');
      both(()=>{
        p([14,bottom-4,23,bottom-16-fire*2,29,bottom-8,'Q',24,bottom-4,14,bottom-4],cream,ink,2.6);
        p([22,49,'Q',34,49,47,43,'Q',44,66+fire*6,28,77+fire*7,'Q',31,59,22,49],
          linear(35,45,31,76,'#e5bca2','#fff5cc','#ffffff'),ink,3.8);
        p([28,52,39,49,'Q',38,56,33,63,'Q',32,56,28,52],'#fff');
      });
      // 短吻，双鼻孔与咧嘴的边界相接。
      p([-27,42,'Q',-26,24,-12,25,'Q',0,29,12,25,'Q',26,24,27,42,'Q',15,54,0,49,'Q',-15,54,-27,42],
        linear(0,25,0,53,hi,main,rich,shade),mark,3);
      both(()=>{o(12,38,6.6,4.1,ink,-0.59);});
      if (fire>0.04) {
        const y=93+37*fire;
        o(0,y,53*fire,53*fire,radial(0,y,53*fire,'#fff9bd','#ffc547ad','#ff412200'));
        o(0,y,19*fire,19*fire,radial(-5,y-6,25*fire,'#fff','#fff8a4','#ffc132','#ff5830'),0,'#ffe699',3*fire);
        o(-5,y-5,7*fire,7*fire,'#ffffea');
      }
    });
  }
  function segment(c,size,color,accent,alpha) {
    draw(c,color,accent,alpha,size,({main,hi,rich,shade,deep,edge,mark,linear,radial,path:p,oval:o,mirror:both})=>{
      o(0,0,97,112,radial(-26,-48,166,hi,main,rich,shade,deep),0,ink,7);
      o(0,0,93,108,null,0,edge,4);
      // 不加外刺。原版的浅色长斑拉出尖角，左右各压一道向后的鳞纹。
      p([-85,-21,'Q',-57,10,-28,5,-45,-14,'Q',-16,-3,0,17,'Q',16,-3,45,-14,28,5,'Q',57,10,85,-21,
         'Q',74,25,39,38,48,22,'Q',17,38,0,78,'Q',-17,38,-48,22,-39,38,'Q',-74,25,-85,-21],
        linear(0,-20,0,78,shade,mark,deep));
      both(()=>{p([10,26,'Q',20,14,38,10,'Q',22,21,10,37],hi);});
      p([0,-78,'C',5,-53,36,-45,17,-19,'Q',12,-11,0,0,'Q',-10,-10,-17,-19,'C',-35,-46,-6,-54,0,-78],
        linear(0,-74,0,0,'#fffdea',accent,edge));
      o(-43,-66,24,9,'rgba(255,255,241,.59)',-0.76);
      o(-65,-38,6,5,'rgba(255,255,241,.64)');
    });
  }
  function tail(c,end,bx,by,base,color,alpha,phase=0) {
    if (!bx && !by) return;
    c.save(); c.translate(end.x,end.y);c.rotate(Math.atan2(-bx,by));
    draw(c,color,'#fffada',Math.min(1,alpha*1.79),cell*.426,({main,hi,rich,shade,deep,edge,mark,linear,radial,path:p,oval:o,mirror:both})=>{
      // 一枚完整短尾：尾根露出半颗珠，三片鳍各占一个清晰轮廓。
      const sway = Math.sin(phase)*6;
      o(0,-42,46,50,radial(-13,-71,87,hi,main,rich,shade),0,ink,6);
      o(-16,-69,12,5,'#ffffffac',-.48);
      both(()=>{
        p([6,-40,'C',34,-54,56,-45,79,-34,69,-27,'Q',94,0,86,47,'Q',58,21,24,23,7,1],
          linear(25,-50,64,38,hi,main,rich,shade),ink,6);
        p([18,-36,'Q',41,-48,69,-34,58,-30,'Q',79,-17,82,22,'Q',61,-21,18,-36],hi);
        p([24,-19,'Q',63,-12,77,27,'Q',47,6,23,14],mark);
        p([48,2,'Q',65,11,77,27,'Q',59,16,44,13],edge);
        p([70,-8,'Q',82,7,84,36,70,16],cream);
      });
      p([0,-65,'Q',17,-36,34,-23,24,-20,'Q',40,-1,50,35,29,26,'Q',27,66,sway,98,
        'Q',-27,66,-29,26,-50,35,'Q',-40,-1,-24,-20,-34,-23,'Q',-17,-36,0,-65],
        linear(0,-60,0,94,hi,main,rich,shade,deep),ink,6);
      p([0,-54,0,16,sway,91,'Q',-22,56,-22,16,-38,23,'Q',-21,-17,0,-54],edge);
      p([0,-32,'Q',24,-2,25,12,13,7,'Q',14,50,sway,80,'Q',-14,50,-13,7,-25,12,'Q',-20,-5,0,-32],mark);
      p([0,-23,'Q',14,0,11,23,'Q',8,55,sway,87,'Q',-10,52,-11,21,'Q',-13,-2,0,-23],linear(0,-23,0,85,cream,'#ffde63','#ff993c',cream));
      p([0,-16,-1,21,sway,67,'Q',-14,7,0,-16],'#fff5b2');
    });
    c.restore();
  }
  return {head,segment,tail};
})();
