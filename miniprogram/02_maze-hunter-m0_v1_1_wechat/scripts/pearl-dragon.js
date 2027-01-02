// 构建时内联到经典皮肤之后。白龙按半径 100 画，沿用 drawCreature 的分节和朝向。
const PEARL_DRAGON_SKIN = (() => {
    const white = '#ffffff', ink = '#133456';

    // 活体直接用原色。断尾和尸体才需要把每一处配色按原有进度压暗。
    function shade(hex, light, opacity = 1) {
        if (light === 1 && opacity === 1) return hex;
        const rgb = hexRgb(hex);
        return rgbStr([rgb[0] * light, rgb[1] * light, rgb[2] * light], opacity);
    }
    function stops(gradient, light, colors) {
        for (let i = 0; i < colors.length; i++) {
            gradient.addColorStop(i / (colors.length - 1), shade(colors[i], light));
        }
        return gradient;
    }
    function linear(ctx, light, x, y, u, v, ...colors) {
        return stops(ctx.createLinearGradient(x, y, u, v), light, colors);
    }
    function pearl(ctx, light, x, y, radius, edge, middle) {
        return stops(ctx.createRadialGradient(x, y, 0, x, y, radius), light, [white, white, middle, edge]);
    }
    function paint(ctx, fill, stroke, width) {
        if (fill) {
            ctx.closePath();
            ctx.fillStyle = fill;
            ctx.fill();
        }
        if (stroke) {
            ctx.lineWidth = width;
            ctx.strokeStyle = stroke;
            ctx.stroke();
        }
    }
    function oval(ctx, x, y, rx, ry, fill, rotation = 0, stroke, width) {
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
        paint(ctx, fill, stroke, width);
    }
    function pair(ctx, draw) {
        ctx.save();
        draw();
        ctx.scale(-1, 1);
        draw();
        ctx.restore();
    }

    function muzzle(ctx, light, open) {
        const height = 11 + 34 * open, base = 69 - 7 * open, width = 30 + 7 * open;
        oval(ctx, 0, base + height * 0.38, width + 7, height * 0.58 + 6, shade('#b2deed', light));
        if (open <= 0.015) {
            ctx.beginPath();
            ctx.moveTo(-29, 68); ctx.quadraticCurveTo(0, 75, 29, 68); ctx.quadraticCurveTo(1, 98, -29, 68);
            paint(ctx, shade('#3b405d', light));
            ctx.beginPath();
            ctx.moveTo(-12, 79); ctx.quadraticCurveTo(0, 73, 12, 79); ctx.quadraticCurveTo(0, 86, -12, 79);
            paint(ctx, shade('#f69087', light));
        } else {
            const bottom = base + height;
            ctx.beginPath();
            ctx.moveTo(-width, base); ctx.quadraticCurveTo(0, base - 14 * open, width, base);
            ctx.bezierCurveTo(width - 2, base + height * 0.6, 18, bottom, 0, bottom);
            ctx.bezierCurveTo(-18, bottom, -width + 2, base + height * 0.6, -width, base);
            paint(ctx, linear(ctx, light, 0, base, 0, bottom, '#511f3f', '#9a3750', '#ff7c69'), shade('#402a46', light), 4.6);
            ctx.beginPath();
            ctx.moveTo(-18, bottom - height * 0.23);
            ctx.quadraticCurveTo(0, bottom - height * 0.56, 18, bottom - height * 0.23);
            ctx.quadraticCurveTo(0, bottom + height * 0.08, -18, bottom - height * 0.23);
            paint(ctx, shade('#ffaf9a', light));
            pair(ctx, () => {
                ctx.beginPath();
                ctx.moveTo(14, base + 1); ctx.lineTo(28, base - 2);
                ctx.quadraticCurveTo(25, base + 9 + 7 * open, 19, base + 10 + 7 * open);
                paint(ctx, shade(white, light));
            });
        }
        // 张嘴时鼻吻微抬，保留上唇的弧线。
        ctx.save();
        ctx.translate(0, -open * 5);
        ctx.beginPath();
        ctx.moveTo(-44, 59); ctx.bezierCurveTo(-44, 40, -26, 33, -10, 38);
        ctx.quadraticCurveTo(0, 41, 10, 38); ctx.bezierCurveTo(26, 33, 44, 40, 44, 59);
        ctx.quadraticCurveTo(42, 72, 26, 74); ctx.quadraticCurveTo(13, 76, 0, 70);
        ctx.quadraticCurveTo(-13, 76, -26, 74); ctx.quadraticCurveTo(-42, 72, -44, 59);
        paint(ctx, linear(ctx, light, 0, 37, 0, 75, '#fdffff', '#d5f4ff', '#a4dce8'), shade('#699fb6', light), 3.2);
        pair(ctx, () => {
            oval(ctx, 19, 53, 8.2, 5.9, shade('#315d78', light), -0.42);
            ctx.beginPath(); ctx.moveTo(13, 45); ctx.quadraticCurveTo(19, 41, 26, 44);
            paint(ctx, null, shade(white, light), 3.7);
        });
        ctx.beginPath(); ctx.moveTo(-33, 66); ctx.quadraticCurveTo(-22, 81, 0, 70); ctx.quadraticCurveTo(22, 81, 33, 66);
        paint(ctx, null, shade(ink, light), 5.5);
        ctx.restore();
        if (open > 0.12) {
            const y = 96 + 38 * open, radius = 33 * open;
            const glow = ctx.createRadialGradient(0, y, 0, 0, y, radius);
            glow.addColorStop(0, 'rgba(255,190,71,0.4)');
            glow.addColorStop(0.5, 'rgba(255,190,71,0.098)');
            glow.addColorStop(1, 'rgba(255,190,71,0)');
            oval(ctx, 0, y, radius, radius, glow);
            oval(ctx, 0, y, 12 * open, 12 * open, '#fff5a8', 0, '#ffb952', 3);
            oval(ctx, -2, y - 2, 7 * open, 7 * open, shade(white, light));
        }
    }

    function head(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy, light = color === white ? 1 : 0) {
        if (isEnemy || !light) {
            return CLASSIC_DRAGON_SKIN.head(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy);
        }
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.lineJoin = ctx.lineCap = 'round';
        ctx.scale(-size / 100, -size / 100); // 画稿鼻尖朝 +Y，游戏局部前方为 -Y。
        oval(ctx, 0, 0, 99, 99, pearl(ctx, light, -24, -29, 135, '#96d4ee', '#e7f9ff'), 0, shade('#93dcff', light), 5.5);
        clearShadow(ctx);
        pair(ctx, () => {
            ctx.beginPath(); ctx.moveTo(42, -65); ctx.bezierCurveTo(45, -85, 69, -84, 77, -111);
            ctx.bezierCurveTo(96, -92, 90, -62, 71, -54); ctx.bezierCurveTo(59, -48, 47, -53, 42, -65);
            paint(ctx, linear(ctx, light, 56, -101, 76, -54, '#fff6a2', '#ffd04d', '#ed9236'), shade('#ad672e', light), 4.2);
            ctx.beginPath(); ctx.moveTo(52, -70); ctx.quadraticCurveTo(69, -83, 77, -99); ctx.quadraticCurveTo(76, -77, 58, -66);
            paint(ctx, shade('#fff7c4', light));
        });
        ctx.beginPath(); ctx.moveTo(-26, -63); ctx.quadraticCurveTo(0, -49, 26, -63);
        ctx.quadraticCurveTo(19, -41, 0, -34); ctx.quadraticCurveTo(-19, -41, -26, -63);
        paint(ctx, linear(ctx, light, 0, -64, 0, -35, '#edfaff', '#92dcf0'));
        pair(ctx, () => {
            oval(ctx, 45, 10, 23.8, 29, shade(ink, light), 0.08);
            oval(ctx, 45, 13, 18.6, 22, linear(ctx, light, 41, -8, 44, 35, '#15294a', '#125a92', '#20bdd1', '#95ffed'));
            oval(ctx, 43, 8, 12.8, 17.5, shade('#0b2744', light));
            oval(ctx, 38, 0, 7.5, 7.5, shade(white, light));
            oval(ctx, 51, 16, 3.1, 3.1, shade(white, light));
            ctx.beginPath(); ctx.moveTo(21, 9); ctx.bezierCurveTo(19, -12, 33, -25, 49, -22);
            ctx.quadraticCurveTo(63, -20, 74, -25); ctx.quadraticCurveTo(71, -12, 62, -9); ctx.quadraticCurveTo(36, -24, 21, 9);
            paint(ctx, shade(ink, light));
            oval(ctx, 69, 42, 12, 5, shade('#89cadd', light, 0.612), -0.33);
        });
        if (showMouth) muzzle(ctx, light, Math.min(1, Math.max(0, shootFlash || 0)));
        ctx.restore();
    }

    function segment(ctx, size, color, accent, alpha, light = color === white ? 1 : 0) {
        if (!light) return CLASSIC_DRAGON_SKIN.segment(ctx, size, color, accent, alpha);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.lineJoin = ctx.lineCap = 'round';
        ctx.scale(size / 100, size / 100);
        oval(ctx, 0, 0, 99, 114, pearl(ctx, light, -32, -46, 166, '#85cadf', '#e1f8ff'), 0, shade('#b6e6fd', light), 3);
        clearShadow(ctx);
        ctx.beginPath(); ctx.moveTo(-86, -7); ctx.quadraticCurveTo(-34, 24, 0, -5); ctx.quadraticCurveTo(34, 24, 86, -7);
        ctx.quadraticCurveTo(65, 48, 0, 71); ctx.quadraticCurveTo(-65, 48, -86, -7);
        paint(ctx, linear(ctx, light, 0, -4, 0, 74, '#c8f6fb', '#65c3dd', '#58afca'));
        ctx.beginPath(); ctx.moveTo(-86, -7); ctx.quadraticCurveTo(-33, 39, 0, 19); ctx.quadraticCurveTo(33, 39, 86, -7);
        ctx.quadraticCurveTo(46, 21, 0, -5); ctx.quadraticCurveTo(-46, 21, -86, -7);
        paint(ctx, shade('#f4feff', light));
        ctx.beginPath(); ctx.moveTo(-24, -27); ctx.quadraticCurveTo(-17, -46, 0, -57); ctx.quadraticCurveTo(17, -46, 24, -27);
        ctx.quadraticCurveTo(14, -12, 0, -7); ctx.quadraticCurveTo(-14, -12, -24, -27);
        paint(ctx, linear(ctx, light, 0, -57, 0, -7, '#ffe784', '#efa84a'));
        oval(ctx, -47, -68, 22, 9, shade(white, light), -0.64);
        ctx.restore();
    }

    function tail(ctx, end, bx, by, base, color, alpha, phase = 0, light = color === white ? 1 : 0) {
        if (!light) return CLASSIC_DRAGON_SKIN.tail(ctx, end, bx, by, base, color, alpha);
        if (!bx && !by) return; // 单头或出生时各节重叠，还没有尾向。
        // 尾巴只占末节这一格：整枚尾鳍（含侧鳍和中央尾羽）以末节中心为圆心，
        // 最宽/最长都压在 24px 格内，拐弯跟着末节原地转，不再甩到隔壁格。
        const unit = Math.min(base, CELL * 0.24) / 100;
        ctx.save();
        ctx.globalAlpha = Math.min(1, alpha * 1.77);
        ctx.lineJoin = ctx.lineCap = 'round';
        ctx.translate(end.x, end.y);
        ctx.rotate(Math.atan2(-bx, by));
        ctx.scale(unit, unit);
        ctx.translate(0, -208.5); // 尾鳍造型包围盒中心挪到末节中心，整枚居中不越格。
        clearShadow(ctx);
        const rim = shade('#5697ad', light);
        pair(ctx, () => {
            ctx.beginPath(); ctx.moveTo(8, 44); ctx.bezierCurveTo(65, 132, 140, 77, 173, 157);
            ctx.bezierCurveTo(141, 146, 133, 176, 163, 215); ctx.bezierCurveTo(94, 199, 49, 271, 22, 187);
            ctx.quadraticCurveTo(8, 146, 8, 44);
            paint(ctx, linear(ctx, light, 46, 94, 125, 214, '#60b8d1', '#b0f5f8', '#fcffff', '#98e5ed'), rim, 7);
            ctx.beginPath(); ctx.moveTo(40, 113); ctx.bezierCurveTo(88, 156, 128, 114, 158, 147);
            ctx.bezierCurveTo(134, 138, 106, 190, 40, 113);
            paint(ctx, shade('#ffbf54', light));
            ctx.beginPath(); ctx.moveTo(39, 151); ctx.bezierCurveTo(67, 193, 104, 157, 139, 194);
            ctx.bezierCurveTo(106, 175, 65, 238, 39, 151);
            paint(ctx, shade('#67bdd0', light));
        });
        const tip = 18 + 19.5 * Math.sin(phase);
        ctx.beginPath(); ctx.moveTo(0, 41); ctx.bezierCurveTo(18, 122, 103, 172, 57, 264);
        ctx.quadraticCurveTo(32, 318, tip, 376); ctx.bezierCurveTo(-68, 333, -96, 275, -56, 192);
        ctx.quadraticCurveTo(-8, 105, 0, 41);
        paint(ctx, linear(ctx, light, 0, 87, 0, 363, '#47a6c0', '#9fe8f3', '#f9ffff', '#abebef'), rim, 7);
        ctx.beginPath(); ctx.moveTo(0, 132); ctx.bezierCurveTo(13, 185, 65, 212, 24, 280);
        ctx.quadraticCurveTo(5, 307, tip, 358); ctx.bezierCurveTo(-44, 297, -61, 261, -28, 200);
        paint(ctx, linear(ctx, light, 0, 140, 0, 340, '#ffd85e', '#ffaf42', '#fff1ac'));
        ctx.beginPath(); ctx.moveTo(-11, 184); ctx.quadraticCurveTo(-47, 252, -14, 288);
        paint(ctx, null, shade('#fff6cd', light), 8);
        ctx.restore();
    }
    return { head, segment, tail };
})();
