"""Automob mekanik parça kitini üretir (Blender 5.x, arka planda).

Kullanım:
    blender --background --factory-startup --python tools/blender/build_kit.py -- app/src/assets/models/automob-kit.glb [onizleme.png]

Sözleşme (app/src/scene/partKit.ts ile birlikte değişmeli):
- Koordinatlar doğrudan Three.js uzayındadır (Y yukarı, X ileri); bu yüzden export_yup kapalıdır.
- wheel_*  : dönme ekseni Y, dış yüz +Y, lastik yarıçapı 1. Çalışma anında wheelR ile ölçeklenir.
- brake_*  : dönme ekseni Z, wheelR = 1 oranında. Kaliper Z'ye göre simetriktir.
- engine_* : orijin motorun üst yüzü (e.y1) ortası, nominal uzunluk 0.55 m.
- seat_*   : orijin makeSeat grubunun orijini, metre cinsinden.
- Malzeme GLB'de taşınmaz; uygulama düğüm adına göre kendi malzemesini atar.
"""
import math
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

TAU = math.tau
parts: dict[str, list] = {}


# ---------- yardımcılar ----------

def emit(name, bm, bevel=0.0, segments=2, subsurf=0, sharp=35.0):
    """bmesh'i değiştiricileri uygulanmış halde `name` düğümünün parçalarına ekler."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new("tmp")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("tmp", me)
    bpy.context.scene.collection.objects.link(ob)
    if bevel:
        m = ob.modifiers.new("b", "BEVEL")
        m.width, m.segments, m.limit_method, m.angle_limit = bevel, segments, "ANGLE", math.radians(30)
    if subsurf:
        m = ob.modifiers.new("s", "SUBSURF")
        m.levels = m.render_levels = subsurf
    dg = bpy.context.evaluated_depsgraph_get()
    out = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    bpy.data.objects.remove(ob)
    out.shade_smooth()
    out.set_sharp_from_angle(angle=math.radians(sharp))
    parts.setdefault(name, []).append(out)


def box(size, center=(0, 0, 0), taper=(1, 1), rot=None):
    """Kutu; taper üst (+Y) yüzün X ve Z ölçeğidir."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        if v.co.y > 0:
            v.co.x *= taper[0]
            v.co.z *= taper[1]
        v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
        if rot:
            v.co = rot @ v.co
        v.co += Vector(center)
    return bm


AXIS = {
    "x": Matrix.Rotation(math.pi / 2, 3, "Y"),
    "y": Matrix.Rotation(-math.pi / 2, 3, "X"),
    "z": Matrix.Identity(3),
}


def cyl(r1, r2, depth, center, axis="y", seg=16):
    """Koni/silindir; r2, eksenin pozitif ucundaki yarıçaptır."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r1, radius2=r2, depth=depth)
    for v in bm.verts:
        v.co = AXIS[axis] @ v.co + Vector(center)
    return bm


def lathe(profile, seg, closed=False, radius_fn=None):
    """(r, y) profilini Y ekseni etrafında döndürür. radius_fn(i, j, r) yarıçapı değiştirebilir."""
    bm = bmesh.new()
    rings = []
    for j in range(seg):
        a = j / seg * TAU
        ring = []
        for i, (r, y) in enumerate(profile):
            rr = radius_fn(i, j, r) if radius_fn else r
            ring.append(bm.verts.new((math.cos(a) * rr, y, math.sin(a) * rr)))
        rings.append(ring)
    n = len(profile)
    for j in range(seg):
        a, b = rings[j], rings[(j + 1) % seg]
        for i in range(n if closed else n - 1):
            k = (i + 1) % n
            bm.faces.new((a[i], b[i], b[k], a[k]))
    return bm


def tube(points, radius, seg=10, steps=8):
    """Catmull-Rom yolu boyunca kapalı uçlu boru."""
    p = [Vector(q) for q in points]
    p = [p[0] * 2 - p[1], *p, p[-1] * 2 - p[-2]]
    path = []
    for i in range(1, len(p) - 2):
        for s in range(steps):
            t = s / steps
            a, b, c, d = p[i - 1], p[i], p[i + 1], p[i + 2]
            path.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t
                               + (3 * b - a - 3 * c + d) * t ** 3))
    path.append(p[-2])
    bm = bmesh.new()
    rings = []
    up = None
    for i, q in enumerate(path):
        tan = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        if up is None:
            up = tan.orthogonal().normalized()
        up = (up - tan * up.dot(tan)).normalized()
        side = tan.cross(up)
        rings.append([bm.verts.new(q + (up * math.cos(k / seg * TAU) + side * math.sin(k / seg * TAU)) * radius)
                      for k in range(seg)])
    for a, b in zip(rings, rings[1:]):
        for k in range(seg):
            m = (k + 1) % seg
            bm.faces.new((a[k], a[m], b[m], b[k]))
    bm.faces.new(rings[0])
    bm.faces.new(rings[-1])
    return bm


def loft(sections):
    """Eşit nokta sayılı kapalı kesitleri birleştirir, uçları kapatır."""
    bm = bmesh.new()
    rings = [[bm.verts.new(q) for q in s] for s in sections]
    for a, b in zip(rings, rings[1:]):
        for k in range(len(a)):
            m = (k + 1) % len(a)
            bm.faces.new((a[k], a[m], b[m], b[k]))
    bm.faces.new(rings[0])
    bm.faces.new(rings[-1])
    return bm


def bolt(name, center, r, h, axis="y"):
    emit(name, cyl(r, r, h, center, axis, 6))


# ---------- tekerlek ----------

def build_wheel():
    hw = 0.31
    # Yanak ve sırt: üç çevresel kanal, blokları ayıran enine oluklar
    half = [(0.645, 0.25), (0.665, 0.275), (0.70, 0.285), (0.78, 0.305), (0.86, hw), (0.925, 0.295),
            (0.965, 0.268), (0.985, 0.24)]
    tread = [(0.995, 0.215), (0.995, 0.135), (0.962, 0.13), (0.962, 0.105), (0.998, 0.10), (1.0, 0.022),
             (0.965, 0.017)]
    prof = half + tread
    prof = prof + [(r, -y) for r, y in reversed(prof)]
    first, last = len(half) - 1, len(prof) - len(half)
    per = 4  # blok başına açısal dilim; dördüncüsü oluk

    def groove(i, j, r):
        if first <= i <= last and r > 0.963:
            shift = 2 if i > len(prof) // 2 else 0  # iki yarıda kaydırılmış desen
            if (j + shift) % per == 0:
                return r - 0.014
        return r

    emit("wheel_tire", lathe(prof, 44 * per, radius_fn=groove), sharp=28)

    # Jant: dış dudak + çukur göbekli gövde
    lip = [(0.665, 0.262), (0.668, 0.285), (0.655, 0.293), (0.635, 0.288), (0.622, 0.262), (0.612, 0.20),
           (0.606, 0.20), (0.628, 0.245)]
    emit("wheel_alloy", lathe(lip, 64, closed=True), sharp=40)
    barrel = [(0.655, -0.285), (0.64, -0.25), (0.60, -0.19), (0.592, 0.0), (0.606, 0.21), (0.62, 0.21),
              (0.608, 0.0), (0.616, -0.18), (0.652, -0.24), (0.668, -0.28)]
    emit("wheel_dark", lathe(barrel, 48, closed=True), sharp=40)

    # Beş çift kol: göbekten dudağa içbükey yüz, dışa doğru incelen kesit
    stations = [(0.13, 0.185, 0.050, 0.075), (0.22, 0.180, 0.040, 0.070), (0.34, 0.190, 0.034, 0.060),
                (0.47, 0.212, 0.031, 0.050), (0.57, 0.238, 0.034, 0.045), (0.622, 0.258, 0.042, 0.04)]
    for i in range(5):
        base = i / 5 * TAU
        for sgn in (-1, 1):
            secs = []
            for r, y, w, d in stations:
                a = base + sgn * (0.13 + 0.10 * (r - 0.13) / 0.49)
                c = Vector((math.cos(a) * r, 0, math.sin(a) * r))
                t = Vector((-math.sin(a), 0, math.cos(a)))
                secs.append([c + t * (w * u) + Vector((0, y + d * v, 0))
                             for u, v in ((-1, -1), (1, -1), (1, -0.25), (0.62, 0), (-0.62, 0), (-1, -0.25))])
            emit("wheel_alloy", loft(secs), sharp=32)

    hub = [(0.0, 0.215), (0.062, 0.215), (0.07, 0.205), (0.075, 0.188), (0.175, 0.188), (0.195, 0.172),
           (0.20, 0.10), (0.0, 0.10)]
    emit("wheel_alloy", lathe(hub, 40), sharp=30)
    emit("wheel_dark", cyl(0.052, 0.048, 0.012, (0, 0.219, 0), seg=24))
    for i in range(5):
        a = (i + 0.5) / 5 * TAU
        bolt("wheel_dark", (math.cos(a) * 0.125, 0.196, math.sin(a) * 0.125), 0.021, 0.03)


# ---------- fren ----------

def build_brake():
    # Hava kanallı, delikli disk: iki yüzey + kanatçıklar
    for s in (-1, 1):
        ring = [(0.30, s * 0.012), (0.54, s * 0.012), (0.54, s * 0.032), (0.535, s * 0.036), (0.305, s * 0.036),
                (0.30, s * 0.032)]
        bm = lathe(ring, 60, closed=True)
        bmesh.ops.rotate(bm, verts=bm.verts, matrix=AXIS["y"].inverted())
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new("disc")
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new("disc", me)
        cut_bm = bmesh.new()
        for k in range(12):
            for n, r in enumerate((0.35, 0.42, 0.49)):
                a = k / 12 * TAU + n * 0.13
                bmesh.ops.create_cone(cut_bm, cap_ends=True, segments=8, radius1=0.013, radius2=0.013, depth=0.2,
                                      matrix=Matrix.Translation((math.cos(a) * r, math.sin(a) * r, 0)))
        cm = bpy.data.meshes.new("cut")
        cut_bm.to_mesh(cm)
        cut_bm.free()
        cutter = bpy.data.objects.new("cut", cm)
        for o in (ob, cutter):
            bpy.context.scene.collection.objects.link(o)
        m = ob.modifiers.new("x", "BOOLEAN")
        m.object, m.operation, m.solver = cutter, "DIFFERENCE", "EXACT"
        dg = bpy.context.evaluated_depsgraph_get()
        out = bmesh.new()
        out.from_mesh(bpy.data.meshes.new_from_object(ob.evaluated_get(dg)))
        bpy.data.objects.remove(ob)
        bpy.data.objects.remove(cutter)
        emit("brake_rotor", out, sharp=30)
    for k in range(30):
        a = k / 30 * TAU
        rot = Matrix.Rotation(a, 3, "Z")
        emit("brake_rotor", box((0.21, 0.012, 0.026), rot @ Vector((0.42, 0, 0)), rot=rot))

    hat = [(0.0, 0.075), (0.17, 0.075), (0.195, 0.062), (0.21, 0.03), (0.31, 0.02), (0.31, -0.02), (0.0, -0.02)]
    bm = lathe(hat, 36)
    bmesh.ops.rotate(bm, verts=bm.verts, matrix=AXIS["y"].inverted())
    emit("brake_hat", bm, sharp=30)

    # Kaliper: diski kavrayan U kesit, yay boyunca süpürülür
    u = [(0.35, -0.105), (0.575, -0.105), (0.588, -0.09), (0.588, 0.09), (0.575, 0.105), (0.35, 0.105),
         (0.335, 0.09), (0.335, 0.048), (0.555, 0.048), (0.555, -0.048), (0.335, -0.048), (0.335, -0.09)]
    a0, a1, n = math.radians(8), math.radians(62), 10
    secs = []
    for k in range(n + 1):
        t = k / n
        a = a0 + (a1 - a0) * t
        squeeze = 1 - 0.16 * abs(2 * t - 1) ** 4
        secs.append([(math.cos(a) * r, math.sin(a) * r, z * (squeeze if abs(z) > 0.05 else 1)) for r, z in u])
    emit("brake_caliper", loft(secs), bevel=0.006, segments=2, sharp=40)
    for deg in (22, 48):
        a = math.radians(deg)
        for s in (-1, 1):
            emit("brake_caliper", cyl(0.055, 0.055, 0.022, (math.cos(a) * 0.45, math.sin(a) * 0.45, s * 0.112), "z", 20),
                 bevel=0.006)
    for deg in (12, 35, 58):
        a = math.radians(deg)
        bolt("brake_caliper", (math.cos(a) * 0.565, math.sin(a) * 0.565, 0.11), 0.014, 0.02, "z")


# ---------- motor ----------

def build_engine():
    # Blok: yağ karteri flanşı, dikey kaburgalar, su tapaları
    emit("engine_block", box((0.52, 0.255, 0.44), (0, -0.178, 0), taper=(1, 0.92)), bevel=0.014, segments=3)
    emit("engine_block", box((0.54, 0.026, 0.52), (0, -0.305, 0)), bevel=0.006)
    emit("engine_block", box((0.535, 0.022, 0.47), (0, -0.062, 0)), bevel=0.005)
    for s in (-1, 1):
        for i in range(5):
            emit("engine_block", box((0.016, 0.20, 0.03), (-0.22 + i * 0.11, -0.19, s * 0.222)), bevel=0.005)
        emit("engine_block", box((0.46, 0.018, 0.026), (0, -0.20, s * 0.222)), bevel=0.005)
        for i in range(4):
            x = -0.165 + i * 0.11
            emit("engine_head", cyl(0.026, 0.026, 0.012, (x, -0.135, s * 0.216), "z", 20), bevel=0.003)
        for i in range(6):
            bolt("engine_head", (-0.24 + i * 0.096, -0.287, s * 0.247), 0.008, 0.014)
        # Motor takozu
        emit("engine_block", box((0.10, 0.07, 0.07), (0.06, -0.24, s * 0.255), taper=(0.7, 0.8)), bevel=0.008)

    # Karter: konik tava, soğutma kanatçıkları, tahliye tapası
    emit("engine_sump", box((0.36, 0.085, 0.36), (0.02, -0.36, 0), taper=(1.28, 1.2)), bevel=0.014, segments=3)
    for i in range(7):
        emit("engine_sump", box((0.008, 0.018, 0.30), (-0.11 + i * 0.043, -0.408, 0)), bevel=0.002)
    bolt("engine_head", (-0.17, -0.375, 0.06), 0.014, 0.03, "x")

    # Silindir kapağı ve triger kapağı
    emit("engine_head", box((0.50, 0.075, 0.45), (0, -0.018, 0), taper=(0.98, 0.94)), bevel=0.01, segments=2)
    emit("engine_head", box((0.03, 0.33, 0.40), (0.272, -0.13, 0), taper=(1, 0.78)), bevel=0.012, segments=2)
    for i in range(5):
        for s in (-1, 1):
            bolt("engine_head", (0.29, -0.26 + i * 0.066, s * (0.178 - i * 0.008)), 0.007, 0.01, "x")

    # Külbütör kapağı: iki eksantrik mili tüneli, ortada bobin yatağı
    emit("engine_cover", box((0.47, 0.03, 0.37), (0, 0.032, 0)), bevel=0.007)
    for s in (-1, 1):
        prof = [(-0.076, 0.04), (-0.07, 0.078), (-0.045, 0.098), (0.045, 0.098), (0.07, 0.078), (0.076, 0.04)]
        secs = [[(x, 0.04 + (y - 0.04) * k, s * 0.103 + z * (0.9 + 0.1 * k)) for z, y in prof]
                for x, k in ((-0.225, 0.72), (-0.21, 0.95), (-0.19, 1), (0.19, 1), (0.21, 0.95), (0.225, 0.72))]
        emit("engine_cover", loft(secs), bevel=0.005, segments=2, sharp=40)
        for i in range(9):
            emit("engine_cover", box((0.007, 0.007, 0.082), (-0.168 + i * 0.042, 0.1, s * 0.103)), bevel=0.002)
        for i in range(5):
            bolt("engine_head", (-0.20 + i * 0.10, 0.05, s * 0.178), 0.0075, 0.014)
    emit("engine_cover", box((0.40, 0.04, 0.05), (0, 0.058, 0)), bevel=0.006)

    # Emme: plenum, gaz kelebeği, dört emme borusu ve yakıt rampası
    pz = -0.262
    emit("engine_head", cyl(0.046, 0.046, 0.42, (0, 0.085, pz), "x", 24), bevel=0.012, segments=3)
    for x in (-0.12, 0, 0.12):
        emit("engine_head", cyl(0.0495, 0.0495, 0.010, (x, 0.085, pz), "x", 24), bevel=0.003)
    emit("engine_head", cyl(0.034, 0.038, 0.06, (0.235, 0.085, pz), "x", 24), bevel=0.004)
    emit("engine_block", box((0.014, 0.082, 0.082), (0.262, 0.085, pz)), bevel=0.01, segments=3)
    for i in range(4):
        x = -0.165 + i * 0.11
        emit("engine_head", tube([(x, 0.105, pz + 0.02), (x, 0.152, -0.215), (x, 0.118, -0.178), (x, 0.012, -0.192)],
                                 0.0195, seg=12, steps=6), sharp=50)
        emit("engine_head", box((0.058, 0.014, 0.05), (x, 0.026, -0.196)), bevel=0.004)
        emit("engine_block", cyl(0.008, 0.011, 0.045, (x + 0.034, 0.055, -0.206), "y", 12))
    emit("engine_block", tube([(-0.17, 0.082, -0.208), (0.21, 0.082, -0.208)], 0.008, seg=10, steps=1))

    # Şanzıman: kavrama muhafazası motora bakar, arkaya doğru incelir
    cy = -0.26
    bell = [(0.0, 0.0), (0.172, 0.0), (0.172, 0.018), (0.158, 0.024), (0.146, 0.09), (0.112, 0.15), (0.104, 0.30),
            (0.110, 0.305), (0.110, 0.322), (0.086, 0.33), (0.062, 0.43), (0.046, 0.44), (0.046, 0.462), (0.0, 0.462)]
    bm = lathe(bell, 32)
    rot = Matrix.Rotation(math.pi / 2, 3, "Z")  # +Y -> -X (arka)
    for v in bm.verts:
        v.co = rot @ v.co + Vector((-0.262, cy, 0))
    emit("engine_gearbox", bm, sharp=30)
    for i in range(8):
        a = (i + 0.5) / 8 * TAU
        r = Matrix.Rotation(a, 3, "X")
        emit("engine_gearbox", box((0.15, 0.022, 0.009), Vector((-0.49, cy, 0)) + r @ Vector((0, 0.108, 0)), rot=r),
             bevel=0.002)
        bolt("engine_gearbox", Vector((-0.288, cy, 0)) + r @ Vector((0, 0.162, 0)), 0.009, 0.014, "x")


# ---------- koltuk ----------

def cushion(size, center, rot=None, dish=0.0, dish_axis="y"):
    """Yastık: bölünmüş kutu, ortası çökük, kenarları kabarık; yüzey alt bölme ile yumuşar."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges, cuts=3, use_grid_fill=True)
    for v in bm.verts:
        c = v.co
        if dish and (c.y if dish_axis == "y" else c.x) > 0.49:
            k = max(0.0, 1 - (abs(c.z) / 0.36) ** 2)
            if dish_axis == "y":
                c.y -= dish * k / size[1]
            else:
                c.x -= dish * k / size[0]
        co = Vector((c.x * size[0], c.y * size[1], c.z * size[2]))
        v.co = (rot @ co if rot else co) + Vector(center)
    return bm


def build_seat():
    lean = Matrix.Rotation(0.14, 3, "Z")
    emit("seat_body", cushion((0.44, 0.13, 0.44), (0.16, 0, 0), dish=0.035), subsurf=1, sharp=60)
    emit("seat_body", cushion((0.13, 0.54, 0.42), (-0.06, 0.28, 0), lean, dish=0.035, dish_axis="x"), subsurf=1, sharp=60)
    emit("seat_body", cushion((0.085, 0.15, 0.24), (-0.115, 0.625, 0), lean), subsurf=1, sharp=60)
    for s in (-1, 1):
        emit("seat_body", cyl(0.006, 0.006, 0.09, (-0.103, 0.54, s * 0.05), "y", 8))
        emit("seat_body", box((0.40, 0.022, 0.028), (0.15, -0.085, s * 0.16)), bevel=0.005)


# ---------- birleştir ve dışa aktar ----------

def finish():
    objs = []
    for name, meshes in parts.items():
        tmp = []
        for me in meshes:
            ob = bpy.data.objects.new(name, me)
            bpy.context.scene.collection.objects.link(ob)
            tmp.append(ob)
        bpy.ops.object.select_all(action="DESELECT")
        for ob in tmp:
            ob.select_set(True)
        bpy.context.view_layer.objects.active = tmp[0]
        if len(tmp) > 1:
            bpy.ops.object.join()
        ob = bpy.context.view_layer.objects.active
        ob.name = ob.data.name = name
        ob.data.materials.clear()
        while ob.data.uv_layers:
            ob.data.uv_layers.remove(ob.data.uv_layers[0])
        ob.data.calc_loop_triangles()
        bad = sum(1 for p in ob.data.polygons if p.area < 1e-12)
        size = tuple(round(d, 3) for d in ob.dimensions)
        print(f"KIT {name}: {len(ob.data.loop_triangles)} ucgen, boyut {size}, dejenere {bad}")
        objs.append(ob)
    return objs


def preview(path, objs):
    """Doğrulama görüntüsü: tüm parçalar yan yana (yalnızca geliştirme sırasında)."""
    offs = {"wheel": (-1.3, 0, 0, 1), "brake": (0.75, 0, 0, 1), "engine": (-0.75, -1.6, 0, 2.0), "seat": (1.1, -2.0, 0, 1.4)}
    cols = {"tire": (.02, .02, .025), "alloy": (.75, .78, .82), "dark": (.05, .06, .08), "caliper": (.7, .04, .04),
            "cover": (.03, .12, .7), "block": (.2, .27, .38), "head": (.6, .64, .7), "sump": (.04, .05, .07)}
    for ob in objs:
        kind, sub = ob.name.split("_")
        x, y, z, s = offs[kind]
        m = Matrix.Translation((x, y, z)) @ Matrix.Rotation(-0.55, 4, "Y") @ Matrix.Rotation(0.35, 4, "X")
        if kind == "wheel":
            m = m @ Matrix.Rotation(math.pi / 2, 4, "X")
        ob.matrix_world = m @ Matrix.Scale(s, 4)
        mat = bpy.data.materials.new(ob.name)
        mat.use_nodes = True
        b = mat.node_tree.nodes["Principled BSDF"]
        b.inputs["Base Color"].default_value = (*cols.get(sub, (.45, .48, .52)), 1)
        b.inputs["Metallic"].default_value = 0.0 if sub in ("tire", "body") else 0.7
        b.inputs["Roughness"].default_value = 0.85 if sub in ("tire", "body") else 0.35
        ob.data.materials.append(mat)
    sc = bpy.context.scene
    world = bpy.data.worlds.new("w")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (.35, .4, .5, 1)
    sc.world = world
    for loc, e in (((4, 5, 6), 900), ((-5, 3, 4), 450)):
        l = bpy.data.lights.new("l", "AREA")
        l.energy, l.size = e, 3
        o = bpy.data.objects.new("l", l)
        o.location = loc
        o.rotation_euler = (Vector((0, -0.8, 0)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        sc.collection.objects.link(o)
    cam = bpy.data.objects.new("c", bpy.data.cameras.new("c"))
    cam.location = (0, -0.75, 9)
    cam.data.lens = 60
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.engine = "CYCLES"
    sc.cycles.samples = 24
    sc.render.resolution_x, sc.render.resolution_y = 1400, 1100
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)


def main():
    args = sys.argv[sys.argv.index("--") + 1:]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    build_wheel()
    build_brake()
    build_engine()
    build_seat()
    objs = finish()
    bpy.ops.export_scene.gltf(
        filepath=args[0], export_format="GLB", export_yup=False, export_materials="NONE",
        export_texcoords=False, export_animations=False, export_skins=False, export_morph=False,
    )
    if len(args) > 1:
        preview(args[1], objs)


main()
