"""
Cria as animações padrão (Idle, Walk, Run, Jump, Fall) para todos os esqueletos `Avatar*_Rig`.

Convenções do esqueleto padrão (frente do personagem = -Y no Blender):
  pernas/braços para frente = rotação X negativa · joelho dobra = X positivo · cotovelo dobra = X negativo
  tronco/cabeça inclinam para frente = X positivo
  braço L abre = Z negativo (R = Z positivo); com o braço levantado acima de ~95° o sinal se inverte.
Cada clipe vira uma trilha NLA com o mesmo nome — exportar com Animation mode = NLA Tracks.
"""
import bpy, math

R = math.radians
CLIPS = ("Idle", "Walk", "Run", "Jump", "Fall")


def mirror(p):
    out = {}
    for k, v in p.items():
        nk = k[:-2] + (".R" if k.endswith(".L") else ".L") if k[-2:] in (".L", ".R") else k
        out[nk] = (v[0], -v[1], -v[2]) if isinstance(v, tuple) else v
    return out


idle_a = {"spine": (2, 0, 0), "head": (-2, 0, 0), "upper_arm.L": (0, 0, -7), "upper_arm.R": (0, 0, 7),
          "forearm.L": (-10, 0, 0), "forearm.R": (-10, 0, 0), "bob": 0.0}
idle_b = {"spine": (4, 0, 0), "head": (1, 0, 2), "upper_arm.L": (2, 0, -10), "upper_arm.R": (2, 0, 10),
          "forearm.L": (-15, 0, 0), "forearm.R": (-15, 0, 0), "bob": -0.012}
walk_c = {"thigh.L": (-25, 0, 0), "shin.L": (5, 0, 0), "thigh.R": (20, 0, 0), "shin.R": (15, 0, 0),
          "upper_arm.L": (20, 0, -6), "upper_arm.R": (-20, 0, 6), "forearm.L": (-12, 0, 0), "forearm.R": (-25, 0, 0),
          "spine": (3, 0, 0), "bob": 0.0}
walk_p = {"thigh.L": (0, 0, 0), "shin.L": (5, 0, 0), "thigh.R": (-5, 0, 0), "shin.R": (40, 0, 0),
          "upper_arm.L": (0, 0, -6), "upper_arm.R": (0, 0, 6), "forearm.L": (-15, 0, 0), "forearm.R": (-15, 0, 0),
          "spine": (3, 0, 0), "bob": 0.03}
run_c = {"thigh.L": (-48, 0, 0), "shin.L": (18, 0, 0), "thigh.R": (32, 0, 0), "shin.R": (65, 0, 0),
         "upper_arm.L": (45, 0, -8), "upper_arm.R": (-55, 0, 8), "forearm.L": (-60, 0, 0), "forearm.R": (-85, 0, 0),
         "spine": (12, 0, -4), "head": (-8, 0, 4), "bob": -0.015}
run_p = {"thigh.L": (12, 0, 0), "shin.L": (25, 0, 0), "thigh.R": (-25, 0, 0), "shin.R": (100, 0, 0),
         "upper_arm.L": (5, 0, -8), "upper_arm.R": (-5, 0, 8), "forearm.L": (-75, 0, 0), "forearm.R": (-75, 0, 0),
         "spine": (10, 0, 0), "head": (-6, 0, 0), "bob": 0.055}
jump_up = {"thigh.L": (-10, 0, 0), "shin.L": (10, 0, 0), "thigh.R": (8, 0, 0), "shin.R": (12, 0, 0),
           "upper_arm.L": (-155, 0, 30), "upper_arm.R": (-155, 0, -30), "forearm.L": (-10, 0, 0), "forearm.R": (-10, 0, 0),
           "spine": (-6, 0, 0), "head": (-8, 0, 0), "bob": 0.02}
jump_tuck = {"thigh.L": (-60, 0, 0), "shin.L": (85, 0, 0), "thigh.R": (-25, 0, 0), "shin.R": (50, 0, 0),
             "upper_arm.L": (-145, 0, 50), "upper_arm.R": (-145, 0, -50), "forearm.L": (-20, 0, 0), "forearm.R": (-20, 0, 0),
             "spine": (8, 0, 0), "head": (-5, 0, 0), "bob": 0.05}
fall_a = {"thigh.L": (-25, 0, -5), "shin.L": (45, 0, 0), "thigh.R": (5, 0, 5), "shin.R": (20, 0, 0),
          "upper_arm.L": (-155, 0, 55), "upper_arm.R": (-135, 0, -40), "forearm.L": (-15, 0, 0), "forearm.R": (-25, 0, 0),
          "spine": (-4, 0, 0), "head": (6, 0, 0), "bob": 0.0}
fall_b = {"thigh.L": (5, 0, -5), "shin.L": (20, 0, 0), "thigh.R": (-25, 0, 5), "shin.R": (45, 0, 0),
          "upper_arm.L": (-135, 0, 40), "upper_arm.R": (-155, 0, -55), "forearm.L": (-25, 0, 0), "forearm.R": (-15, 0, 0),
          "spine": (-4, 0, 0), "head": (6, 0, 0), "bob": 0.0}

SPEC = {
    "Idle": [(1, idle_a), (31, idle_b), (61, idle_a)],
    "Walk": [(1, walk_c), (9, walk_p), (17, mirror(walk_c)), (25, mirror(walk_p)), (33, walk_c)],
    "Run": [(1, run_c), (6, run_p), (11, mirror(run_c)), (16, mirror(run_p)), (21, run_c)],
    "Jump": [(1, jump_up), (8, jump_tuck), (13, jump_tuck)],
    "Fall": [(1, fall_a), (9, fall_b), (17, fall_a)],
}


def animate(arm):
    ad = arm.animation_data_create()
    for t in list(ad.nla_tracks): ad.nla_tracks.remove(t)
    bones = [pb.name for pb in arm.pose.bones if pb.name != "root"]
    for pb in arm.pose.bones: pb.rotation_mode = 'XYZ'
    prefix = arm.name.replace("_Rig", "")
    for clip in CLIPS:
        name = f"{prefix}_{clip}"
        old = bpy.data.actions.get(name)
        if old: bpy.data.actions.remove(old)
        act = bpy.data.actions.new(name); act.use_fake_user = True
        ad.action = act
        for frame, pose in SPEC[clip]:
            for b in bones:
                pb = arm.pose.bones[b]; v = pose.get(b, (0, 0, 0))
                pb.rotation_euler = (R(v[0]), R(v[1]), R(v[2])); pb.keyframe_insert("rotation_euler", frame=frame)
            h = arm.pose.bones["hips"]; h.location = (0, pose.get("bob", 0.0), 0)
            h.keyframe_insert("location", frame=frame)
        ad.action = None
        track = ad.nla_tracks.new(); track.name = clip   # nome do clipe no .glb
        track.strips.new(clip, 1, act).name = clip
    for pb in arm.pose.bones: pb.rotation_euler = (0, 0, 0); pb.location = (0, 0, 0)
    return [t.name for t in ad.nla_tracks]


result = {o.name: animate(o) for o in bpy.data.objects if o.type == 'ARMATURE' and o.name.startswith("Avatar") and o.name != "Avatar_Rig"}
print(result)
