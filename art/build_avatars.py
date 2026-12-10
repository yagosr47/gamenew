"""
Gera os avatares padrão da plataforma (masculino e feminino) no Blender.

Uso: Blender ▸ Scripting ▸ abrir este arquivo ▸ Run Script.
Cria as cenas `avatar_male` e `avatar_female`, cada uma com `Avatar<V>_Mesh` + `Avatar<V>_Rig`,
usando o esqueleto padrão (ver ARCHITECTURE.md §6.1). As animações são criadas por
`art/animate_avatars.py`.
"""
import bpy, bmesh, math
from mathutils import Vector

R = math.radians


def srgb(h):
    h = h.lstrip('#'); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((x + 0.055) / 1.055) ** 2.4 if x > 0.04045 else x / 12.92 for x in c)


def mat(name, hexc, rough=0.6, metal=0.0, emit=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF"); c = srgb(hexc)
    b.inputs["Base Color"].default_value = (*c, 1); b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal; b.inputs["Emission Strength"].default_value = emit
    if emit: b.inputs["Emission Color"].default_value = (*c, 1)
    m.diffuse_color = (*[int(hexc.lstrip('#')[i:i + 2], 16) / 255 for i in (0, 2, 4)], 1)
    return m


M = dict(
    skin=mat("Skin", "#F0C8A0", 0.55), navy=mat("Hoodie_Navy", "#1F2A44", 0.8),
    navy2=mat("Hoodie_Navy_Dark", "#18213A", 0.85), vest=mat("Vest_Black", "#202226", 0.5),
    orange=mat("Trim_Orange", "#E8742A", 0.5), zip=mat("Zipper", "#7C8088", 0.4, 0.5),
    pants=mat("Pants_Gray", "#45484E", 0.9), pants2=mat("Pants_Gray_Dark", "#393C41", 0.9),
    shoe=mat("Shoe_Slate", "#4B5466", 0.7), white=mat("Sole_White", "#E9EAEC", 0.6),
    teal=mat("Cap_Teal", "#1F7E89", 0.6), teal2=mat("Cap_Teal_Dark", "#196A73", 0.6),
    hair=mat("Hair_Brown", "#6E3F22", 0.6), phones=mat("Headphones", "#3F434A", 0.4),
    phones2=mat("Headphones_Pad", "#2A2D32", 0.7), bag=mat("Backpack_Black", "#26282D", 0.7),
    eye=mat("Eye_Black", "#121212", 0.3), shine=mat("Eye_Shine", "#FFFFFF", 0.3, 0, 0.5),
    mouth=mat("Mouth", "#3A1A12", 0.5), lips=mat("Mouth_Female", "#8A2E22", 0.5),
    tee=mat("Tee_White", "#DADDE2", 0.8),
)
PARTS = []


def finish(o, bone, m, smooth=True):
    o.data.materials.clear(); o.data.materials.append(m)
    vg = o.vertex_groups.new(name=bone); vg.add(list(range(len(o.data.vertices))), 1.0, 'REPLACE')
    for p in o.data.polygons: p.use_smooth = smooth
    o.select_set(False); PARTS.append(o); return o


def _new(op, **kw):
    bpy.ops.object.select_all(action='DESELECT'); op(**kw); return bpy.context.active_object


def _apply(o, s=(1, 1, 1), rot=(0, 0, 0)):
    o.scale = s; o.rotation_euler = [R(a) for a in rot]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def box(bone, m, c, s, bevel=0.02, seg=3, rot=(0, 0, 0)):
    o = _new(bpy.ops.mesh.primitive_cube_add, size=1, location=c); _apply(o, s, rot)
    if bevel > 0:
        md = o.modifiers.new("b", "BEVEL"); md.width = bevel; md.segments = seg; md.limit_method = 'NONE'
        bpy.ops.object.modifier_apply(modifier=md.name)
    return finish(o, bone, m)


def ell(bone, m, c, s, seg=16, rings=8, rot=(0, 0, 0)):
    o = _new(bpy.ops.mesh.primitive_uv_sphere_add, segments=seg, ring_count=rings, radius=1, location=c)
    _apply(o, s, rot); return finish(o, bone, m)


def cyl(bone, m, c, r, d, rot=(0, 0, 0), seg=16):
    o = _new(bpy.ops.mesh.primitive_cylinder_add, vertices=seg, radius=r, depth=d, location=c)
    _apply(o, (1, 1, 1), rot); return finish(o, bone, m)


def cone(bone, m, c, r, d, rot=(0, 0, 0)):
    o = _new(bpy.ops.mesh.primitive_cone_add, vertices=8, radius1=r, radius2=0.004, depth=d, location=c)
    _apply(o, (1, 1, 1), rot); return finish(o, bone, m, False)


def torus(bone, m, c, major, minor, rot=(0, 0, 0), scale=(1, 1, 1)):
    o = _new(bpy.ops.mesh.primitive_torus_add, major_segments=24, minor_segments=8,
             major_radius=major, minor_radius=minor, location=c)
    _apply(o, scale, rot); return finish(o, bone, m)


def hemi(bone, m, c, s):
    me = bpy.data.meshes.new("hemi"); bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=1)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -1e-4], context='VERTS')
    for v in bm.verts: v.co = Vector((v.co.x * s[0] + c[0], v.co.y * s[1] + c[1], v.co.z * s[2] + c[2]))
    bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new("hemi", me); bpy.context.collection.objects.link(o)
    return finish(o, bone, m)


def shell(bone, m, c, s, bevel, cut_front_y):
    """Caixa arredondada sem a parte da frente (cabelo que contorna a cabeça)."""
    o = box(bone, m, c, s, bevel, 4); PARTS.pop()
    bm = bmesh.new(); bm.from_mesh(o.data)
    kill = [f for f in bm.faces if f.calc_center_median().y < cut_front_y]
    bmesh.ops.delete(bm, geom=kill, context='FACES'); bm.to_mesh(o.data); bm.free()
    PARTS.append(o); return o


def arc(bone, m, center, width, depth, thick):
    cu = bpy.data.curves.new("arc", 'CURVE'); cu.dimensions = '3D'
    cu.bevel_depth = thick; cu.bevel_resolution = 2
    sp = cu.splines.new('POLY'); n = 9; sp.points.add(n - 1)
    for i in range(n):
        t = -1 + 2 * i / (n - 1)
        sp.points[i].co = (center[0] + width * t, center[1], center[2] + depth * t * t, 1)
    o = bpy.data.objects.new("arc", cu); bpy.context.collection.objects.link(o)
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.convert(target='MESH'); return finish(bpy.context.active_object, bone, m)


def build(variant):
    female = variant == "female"; sname = f"avatar_{variant}"
    scn = bpy.data.scenes.get(sname) or bpy.data.scenes.new(sname); bpy.context.window.scene = scn
    for o in list(scn.objects): bpy.data.objects.remove(o, do_unlink=True)
    scn.render.fps = 30; PARTS.clear()

    # Pernas e tênis
    for s, sx in (("L", 1), ("R", -1)):
        box(f"thigh.{s}", M["pants"], (0.1 * sx, 0, 0.63), (0.18, 0.19, 0.33), 0.03)
        box(f"thigh.{s}", M["pants2"], (0.193 * sx, 0, 0.60), (0.022, 0.11, 0.12), 0.008)
        box(f"shin.{s}", M["pants"], (0.1 * sx, 0, 0.30), (0.172, 0.182, 0.34), 0.03)
        box(f"shin.{s}", M["shoe"], (0.1 * sx, -0.025, 0.075), (0.18, 0.27, 0.10), 0.035)
        box(f"shin.{s}", M["white"], (0.1 * sx, -0.025, 0.013), (0.19, 0.28, 0.026), 0.01)
        box(f"shin.{s}", M["shoe"], (0.1 * sx, 0.01, 0.13), (0.185, 0.19, 0.03), 0.012)
        for y, z in ((-0.06, 0.123), (-0.10, 0.115), (-0.14, 0.106)):
            box(f"shin.{s}", M["white"], (0.1 * sx, y, z), (0.09, 0.012, 0.012), 0.004, 2)

    # Quadril, moletom e colete acolchoado
    box("hips", M["pants"], (0, 0, 0.80), (0.40, 0.21, 0.12), 0.03)
    box("hips", M["navy"], (0, 0, 0.845), (0.415, 0.235, 0.05), 0.02)
    box("spine", M["navy"], (0, 0, 1.03), (0.40, 0.22, 0.40), 0.04)
    for sx in (1, -1):
        box("spine", M["vest"], (0.1375 * sx, 0, 1.035), (0.155, 0.245, 0.35), 0.035)
        for z in (0.93, 1.02, 1.11):
            box("spine", M["vest"], (0.1375 * sx, 0, z), (0.148, 0.25, 0.012), 0.005, 2)
        box("spine", M["orange"], (0.062 * sx, -0.121, 1.035), (0.01, 0.008, 0.33), 0.003, 1)
        box("spine", M["zip"], (0.071 * sx, -0.123, 1.035), (0.006, 0.006, 0.33), 0.002, 1)
        box("spine", M["orange"], (0.15 * sx, -0.124, 0.93), (0.012, 0.006, 0.085), 0.003, 1, rot=(0, -14 * sx, 0))
        cyl("spine", M["zip"], (0.03 * sx, -0.116, 1.10), 0.005, 0.11)
        ell("spine", M["zip"], (0.03 * sx, -0.116, 1.045), (0.009, 0.009, 0.012), 8, 4)
    box("spine", M["vest"], (0, 0.075, 1.035), (0.43, 0.095, 0.35), 0.035)
    for z in (0.93, 1.02, 1.11):
        box("spine", M["vest"], (0, 0.077, z), (0.42, 0.099, 0.012), 0.005, 2)
    box("spine", M["tee"], (0, -0.108, 1.2), (0.09, 0.01, 0.03), 0.005)
    torus("spine", M["navy"], (0, 0.01, 1.215), 0.12, 0.035, scale=(1.05, 0.95, 1))
    box("spine", M["navy"], (0, 0.10, 1.23), (0.28, 0.09, 0.09), 0.04)

    # Fone de ouvido no pescoço
    torus("spine", M["phones"], (0, 0.02, 1.245), 0.14, 0.017, scale=(1, 0.9, 1))
    for sx in (1, -1):
        cyl("spine", M["phones"], (0.118 * sx, -0.098, 1.218), 0.058, 0.042, rot=(90, 0, 22 * sx), seg=24)
        cyl("spine", M["phones2"], (0.126 * sx, -0.118, 1.218), 0.042, 0.008, rot=(90, 0, 22 * sx), seg=20)

    # Mochila
    box("spine", M["bag"], (0, 0.205, 1.04), (0.30, 0.15, 0.32), 0.05, 3)
    box("spine", M["bag"], (0, 0.287, 0.97), (0.22, 0.035, 0.12), 0.015)
    box("spine", M["zip"], (0, 0.306, 1.0), (0.16, 0.004, 0.006), 0.002, 1)
    torus("spine", M["bag"], (0, 0.20, 1.21), 0.04, 0.011, rot=(90, 0, 0))
    for sx in (1, -1):
        box("spine", M["bag"], (0.13 * sx, 0.02, 1.222), (0.05, 0.27, 0.02), 0.008)
        box("spine", M["bag"], (0.165 * sx, -0.126, 1.075), (0.045, 0.012, 0.28), 0.006)

    # Braços
    for s, sx in (("L", 1), ("R", -1)):
        box(f"upper_arm.{s}", M["navy"], (0.278 * sx, 0, 1.09), (0.14, 0.15, 0.24), 0.045)
        box(f"forearm.{s}", M["navy"], (0.28 * sx, 0, 0.875), (0.135, 0.145, 0.22), 0.04)
        box(f"forearm.{s}", M["navy2"], (0.28 * sx, 0, 0.778), (0.145, 0.155, 0.04), 0.015)
        box(f"forearm.{s}", M["skin"], (0.28 * sx, -0.005, 0.705), (0.11, 0.115, 0.11), 0.04)
        box(f"forearm.{s}", M["skin"], (0.252 * sx, -0.06, 0.72), (0.04, 0.04, 0.06), 0.015)

    # Cabeça e rosto
    box("head", M["skin"], (0, 0, 1.40), (0.30, 0.28, 0.30), 0.075, 4)
    for sx in (1, -1):
        ell("head", M["eye"], (0.055 * sx, -0.139, 1.425), (0.022, 0.009, 0.03), 16, 8)
        ell("head", M["shine"], (0.061 * sx, -0.147, 1.436), (0.006, 0.003, 0.007), 8, 4)
        if female:
            box("head", M["eye"], (0.074 * sx, -0.141, 1.452), (0.018, 0.006, 0.005), 0.002, 1, rot=(0, -25 * sx, 0))
    arc("head", M["lips"] if female else M["mouth"], (0, -0.142, 1.348), 0.045, 0.016, 0.0055)

    # Cabelo
    if female:
        shell("head", M["hair"], (0, 0.01, 1.41), (0.33, 0.31, 0.30), 0.08, -0.085)
        for sx in (1, -1):
            # franja repartida: mais alta no centro, descendo para as laterais
            box("head", M["hair"], (0.08 * sx, -0.147, 1.512), (0.12, 0.02, 0.05), 0.018, 3, rot=(0, 12 * sx, 0))
            box("head", M["hair"], (0.152 * sx, -0.11, 1.36), (0.03, 0.06, 0.17), 0.015, 3)
        ell("head", M["hair"], (0, 0.205, 1.455), (0.055, 0.06, 0.085), 16, 8, rot=(28, 0, 0))
        ell("head", M["hair"], (0, 0.235, 1.36), (0.045, 0.05, 0.09), 16, 8, rot=(-6, 0, 0))
        cone("head", M["hair"], (0, 0.232, 1.265), 0.036, 0.08, rot=(180, 0, 0))
        torus("head", M["teal2"], (0, 0.19, 1.485), 0.03, 0.009, rot=(62, 0, 0))
    else:
        shell("head", M["hair"], (0, 0.008, 1.47), (0.325, 0.305, 0.2), 0.06, -0.09)
        for sx in (1, -1):
            box("head", M["hair"], (0.154 * sx, -0.07, 1.425), (0.022, 0.045, 0.08), 0.006)
        for x in (-0.09, -0.03, 0.03, 0.09):
            cone("head", M["hair"], (x, 0.15, 1.365), 0.03, 0.06, rot=(180, 0, 0))
        for x, rz in ((-0.035, -10), (0.0, 0), (0.04, 12)):
            cone("head", M["hair"], (x, -0.13, 1.575), 0.03, 0.09, rot=(-35, rz, 0))

    # Boné (feminino: aba para frente; masculino: aba para trás)
    hemi("head", M["teal"], (0, 0, 1.51), (0.165, 0.155, 0.125))
    ell("head", M["teal"], (0, 0, 1.637), (0.017, 0.017, 0.01), 12, 6)
    box("head", M["teal2"], (0, 0, 1.513), (0.335, 0.315, 0.02), 0.008)
    by = -0.215 if female else 0.215
    box("head", M["teal"], (0, by, 1.52), (0.2, 0.14, 0.014), 0.006, 2, rot=(-8 if female else 8, 0, 0))
    box("head", M["teal2"], (0, -by * 0.71, 1.545), (0.08, 0.01, 0.02), 0.004)

    # Junta tudo e cria o esqueleto padrão
    bpy.ops.object.select_all(action='DESELECT')
    for o in PARTS: o.select_set(True)
    bpy.context.view_layer.objects.active = PARTS[0]; bpy.ops.object.join()
    body = bpy.context.active_object; V = variant.capitalize()
    body.data.transform(body.matrix_basis); body.matrix_basis.identity()
    body.name = f"Avatar{V}_Mesh"; body.data.name = body.name
    minz = min(v.co.z for v in body.data.vertices)
    for v in body.data.vertices: v.co.z -= minz

    bpy.ops.object.armature_add(enter_editmode=True, location=(0, 0, 0))
    arm = bpy.context.active_object; arm.name = f"Avatar{V}_Rig"; arm.data.name = arm.name
    eb = arm.data.edit_bones; eb.remove(eb[0])

    def bone(n, h, t, p=None, con=False, d=True):
        b = eb.new(n); b.head = h; b.tail = t; b.roll = 0; b.use_deform = d
        if p: b.parent = eb[p]; b.use_connect = con

    bone("root", (0, 0, 0), (0, 0.25, 0), d=False)
    bone("hips", (0, 0, 0.78), (0, 0, 0.92), "root")
    bone("spine", (0, 0, 0.92), (0, 0, 1.22), "hips", True)
    bone("head", (0, 0, 1.22), (0, 0, 1.62), "spine", True)
    for s, sx in (("L", 1), ("R", -1)):
        bone(f"upper_arm.{s}", (0.272 * sx, 0, 1.19), (0.278 * sx, 0, 0.98), "spine")
        bone(f"forearm.{s}", (0.278 * sx, 0, 0.98), (0.282 * sx, 0, 0.70), f"upper_arm.{s}", True)
        bone(f"thigh.{s}", (0.1 * sx, 0, 0.79), (0.1 * sx, 0, 0.46), "hips")
        bone(f"shin.{s}", (0.1 * sx, 0, 0.46), (0.1 * sx, 0, 0.07), f"thigh.{s}", True)
    bpy.ops.object.mode_set(mode='OBJECT')
    body.parent = arm
    md = body.modifiers.new("Armature", "ARMATURE"); md.object = arm
    return {"tris": sum(len(p.vertices) - 2 for p in body.data.polygons),
            "top": round(max(v.co.z for v in body.data.vertices), 3)}


result = {"male": build("male"), "female": build("female")}
print(result)
