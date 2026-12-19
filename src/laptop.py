"""Trusted Blender scene. Render a camera move into a 16:9 screen."""
import sys
import math
import bpy
from mathutils import Vector, Matrix

source, directory, frames, width = sys.argv[-4:]
frames, width = int(frames), int(width)
bpy.ops.wm.read_factory_settings(use_empty=True)
s = bpy.context.scene
s.render.engine = 'CYCLES'
s.cycles.samples = 8
s.cycles.max_bounces = 1
s.cycles.use_denoising = False
s.render.resolution_x = width
s.render.resolution_y = width * 9 // 16
s.render.resolution_percentage = 100
s.render.film_transparent = True
s.view_settings.view_transform = 'Standard'
s.world = bpy.data.worlds.new('Studio')
s.world.color = (.26, .32, .36)
s.render.image_settings.color_mode = 'RGBA'


def material(name, color, metal=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Metallic'].default_value = metal
    return m


alloy = material('Aluminium', (.42, .48, .54), .76)
dark = material('Graphite', (.018, .021, .026))
glass = material('Glass', (.004, .005, .006))
pad = material('Trackpad', (.32, .38, .44), .62)


def box(x, y, z, w, h, d, m, radius):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, z))
    obj = bpy.context.object
    obj.dimensions = w, h, d
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(m)
    mod = obj.modifiers.new('Edges', 'BEVEL')
    mod.width, mod.segments = radius, 4
    obj.modifiers.new('Normals', 'WEIGHTED_NORMAL')


box(0, 0, -.065, 6.66, 3.92, .112, alloy, .055)
box(0, 0, -.01, 6.62, 3.88, .019, glass, .009)
box(0, -2, 1.94, 6.68, .15, 4, alloy, .065)
box(0, -1.92, 2.98, 2.5, .012, 1.54, pad, .005)
box(0, -1.92, 1.14, 5.96, .014, 1.87, dark, .006)
silver = material('Trim', (.7, .78, .82), .85)
ink = material('Legends', (.85, .89, .93))
lens = material('Lens', (.02, .13, .22), .45)
box(0, -1.927, 2.98, 2.54, .014, 1.58, dark, .006)
box(0, -1.97, .076, 5.85, .16, .15, glass, .07)
box(0, -1.946, 3.935, 1.15, .043, .022, dark, .01)
for x in (-3.15, 3.15):
    for j in range(26):
        box(x, -1.924, .38+.059*j, .16, .005, .017, dark, .002)
for z in (.52, .94, 1.54):
    box(3.34, -2, z, .01, .064, .26, glass, .004)
for r, z, mat in [(.053,.002,silver),(.046,.005,dark),(.029,.008,lens)]:
    bpy.ops.mesh.primitive_cylinder_add(radius=r,depth=.003,location=(0,1.87,z))
    bpy.context.object.data.materials.append(mat)
labels=[' 1234567890-= ', ' QWERTYUIOP[] ',' ASDFGHJKL;   ',' ZXCVBNM,./   ','              ']
for row in range(5):
    for col in range(14):
        if row == 4 and 5 <= col <= 8:
            continue
        key = labels[row][col]
        if key.strip():
            bpy.ops.object.text_add(location=((col-6.5)*.42,-1.858,.42+row*.36),rotation=(-math.pi/2,0,0))
            label = bpy.context.object.data
            label.body, label.size = key, .135
            label.align_x = label.align_y = 'CENTER'
            label.materials.append(ink)
        space = row == 4 and col == 4
        box((col - 6.5 + (2 if space else 0)) * .42, -1.89, .42 + row * .36,
            2.06 if space else .38, .06, .32, dark, .028)

bpy.ops.mesh.primitive_plane_add(size=2)
screen = bpy.context.object
screen.scale = (3.2, 1.8, 1)
m = material('Display', (0, 0, 0))
screen.data.materials.append(m)
nodes = m.node_tree.nodes
tex = nodes.new('ShaderNodeTexImage')
tex.image = bpy.data.images.load(source)
tex.extension = 'EXTEND'
emission = nodes.new('ShaderNodeEmission')
# Softbox reflection moving across the glass with camera yaw.
link = m.node_tree.links.new
uv = nodes.new('ShaderNodeTexCoord')
axis = nodes.new('ShaderNodeVectorMath')
axis.operation = 'DOT_PRODUCT'
axis.inputs[1].default_value = (1, -.32, 0)
link(uv.outputs['UV'], axis.inputs[0])
delta = nodes.new('ShaderNodeMath')
delta.operation = 'SUBTRACT'
link(axis.outputs['Value'], delta.inputs[0])
absolute = nodes.new('ShaderNodeMath')
absolute.operation = 'ABSOLUTE'
link(delta.outputs[0], absolute.inputs[0])
glow = nodes.new('ShaderNodeMapRange')
glow.interpolation_type = 'SMOOTHERSTEP'
glow.inputs[2].default_value = .18
glow.inputs[3].default_value = .26
glow.inputs[4].default_value = 0
link(absolute.outputs[0], glow.inputs[0])
mix = nodes.new('ShaderNodeMixRGB')
mix.inputs[2].default_value = (.86,.95,1,1)
link(glow.outputs[0], mix.inputs[0])
link(tex.outputs[0], mix.inputs[1])
link(mix.outputs[0], emission.inputs[0])
m.node_tree.links.new(emission.outputs[0], nodes['Material Output'].inputs[0])
for pos, color in [((-4, 6, 3), (1, .9, .74)), ((5, 2, -3), (.52, .87, 1))]:
    bpy.ops.object.light_add(type='AREA', location=pos)
    lamp = bpy.context.object
    lamp.data.energy, lamp.data.size, lamp.data.color = 680, 5, color
    lamp.rotation_euler = (-Vector(pos)).to_track_quat('-Z', 'Y').to_euler()
bpy.ops.object.camera_add()
cam = s.camera = bpy.context.object
cam.data.lens = 45
for i in range(frames):
    t = i / (frames - 1)
    a = (1 + math.cos(math.pi * t)) / 2
    delta.inputs[1].default_value = 1.5 - 1.72*a
    distance = 8 + 7.9 * a
    cam.location = (distance * math.sin(.49*a), 4.15*a, distance * math.cos(.49*a))
    back = (cam.location - Vector((0, -.76*a, 0))).normalized()
    right = Vector((0, 1, 0)).cross(back).normalized()
    cam.rotation_euler = Matrix((right, back.cross(right), back)).transposed().to_euler()
    s.render.filepath = f'{directory}/{i:04}.png'
    bpy.ops.render.render(write_still=True)
