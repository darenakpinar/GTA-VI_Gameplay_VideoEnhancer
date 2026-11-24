"""Author the FORGE Model Lab loop in Blender and export the same shot as glTF.

Run from the repository root with Blender in background mode and --python.
"""

from math import cos, pi, sin
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector


ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / 'art/liquid-metal'
PUBLIC = ROOT / 'public/model-lab'
FPS = 60
LOOP_FRAMES = 8 * FPS
TAU = 2 * pi


def studio_environment(path):
    """Create a linear-light equirectangular map of broad studio softboxes."""
    width, height = 1024, 512
    longitude = (np.arange(width) + 0.5) * TAU / width - pi
    latitude = (np.arange(height) + 0.5) * pi / height - pi / 2
    lon, lat = np.meshgrid(longitude, latitude)
    rays = np.stack((np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)), axis=-1)
    rgb = np.broadcast_to(np.array([0.022, 0.028, 0.042]), (height, width, 3)).copy()

    def panel(azimuth, elevation, half_width, half_height, color, level):
        direction = np.array([cos(elevation) * cos(azimuth), cos(elevation) * sin(azimuth), sin(elevation)])
        side = np.array([-sin(azimuth), cos(azimuth), 0])
        up = np.cross(direction, side)
        depth = rays @ direction
        x = np.abs(rays @ side) / np.maximum(depth, 0.001) / half_width
        y = np.abs(rays @ up) / np.maximum(depth, 0.001) / half_height
        intensity = np.exp(-2 * (x**6 + y**6)) * (depth > 0)
        rgb[:] += intensity[..., None] * np.asarray(color) * level

    panel(-1.7, 0.44, 0.40, 0.80, (0.87, 0.95, 1.0), 6.4)
    panel(-0.2, 0.62, 0.16, 0.56, (0.53, 0.78, 1.0), 7.8)
    panel(1.04, 0.17, 0.33, 0.64, (0.71, 0.97, 0.55), 3.3)
    panel(2.38, 0.45, 0.36, 0.50, (0.39, 0.63, 1.0), 4.1)
    panel(-2.8, -0.18, 0.67, 0.12, (0.80, 0.85, 1.0), 2.0)
    panel(0.1, 1.34, 0.72, 0.29, (0.86, 0.94, 1.0), 5.8)

    image = bpy.data.images.new('FORGE softbox studio', width=width, height=height, float_buffer=True)
    rgba = np.concatenate((rgb, np.ones((height, width, 1))), axis=-1).astype(np.float32)
    image.pixels.foreach_set(rgba.ravel())
    image.filepath_raw = str(path)
    image.file_format = 'HDR'
    image.save()
    bpy.data.images.remove(image)
    image = bpy.data.images.load(str(path))
    image.pack()
    return image


def surface(name, color, metallic, roughness, coat=0.0, specular=0.5):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    shader = material.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Metallic'].default_value = metallic
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Specular IOR Level'].default_value = specular
    shader.inputs['Coat Weight'].default_value = coat
    shader.inputs['Coat Roughness'].default_value = 0.22
    material.diffuse_color = (*color, 1)
    return material


def ribbon_vertex(turn, section, deform_a=0, deform_b=0):
    # A closed, non-self-intersecting ribbon, evaluated with identical vertex order for all poses.
    radius = 1 + 0.12 * sin(3 * turn + 0.6) + 0.065 * sin(2 * turn - 0.72)
    radius += 0.075 * deform_a * sin(2 * turn + 0.35) + 0.065 * deform_b * cos(3 * turn)
    twist = 0.94 * sin(turn + 0.28) + 0.71 * sin(2 * turn - 0.63) + 0.43 * sin(3 * turn + 1.15)
    twist += 0.26 * deform_a * cos(turn) + 0.24 * deform_b * sin(2 * turn)
    width = 0.265 + 0.09 * cos(2 * turn + 0.7) + 0.045 * sin(3 * turn)
    u = width * cos(section)
    v = (0.115 + 0.035 * sin(3 * turn + 1.0)) * sin(section)
    radial = u * cos(twist) - v * sin(twist)
    depth = u * sin(twist) + v * cos(twist)
    return (
        (1.24 * radius + radial) * cos(turn) + 0.065 * sin(2 * turn),
        0.21 * sin(2 * turn - 0.65) + 0.20 * cos(turn + 0.28) + depth + 0.11 * deform_b * sin(2 * turn),
        (1.08 * radius + radial) * sin(turn) + 0.12 * cos(turn + 0.23) + 0.09 * deform_a * cos(2 * turn),
    )


def sculpture(chrome):
    rings, slices = 192, 40
    coordinates = [(TAU * ring / rings, TAU * side / slices) for ring in range(rings) for side in range(slices)]
    faces = []
    for ring in range(rings):
        for side in range(slices):
            this = ring * slices
            after = ((ring + 1) % rings) * slices
            next_side = (side + 1) % slices
            faces.append((this + side, this + next_side, after + next_side, after + side))
    mesh = bpy.data.meshes.new('Continuous liquid-metal surface')
    mesh.from_pydata([ribbon_vertex(*point) for point in coordinates], [], faces)
    mesh.update()
    obj = bpy.data.objects.new('Liquid ribbon', mesh)
    bpy.context.collection.objects.link(obj)
    # This winding points outwards along the tube, including its inner contour.
    for face in mesh.polygons:
        face.use_smooth = True
    mesh.materials.append(chrome)
    obj.shape_key_add(name='Basis')
    form_a = obj.shape_key_add(name='Flow A')
    form_b = obj.shape_key_add(name='Flow B')
    for item, angles in enumerate(coordinates):
        form_a.data[item].co = ribbon_vertex(*angles, deform_a=1)
        form_b.data[item].co = ribbon_vertex(*angles, deform_b=1)
    return obj, form_a, form_b


def droplet(name, scale, phase, material):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4, radius=1)
    obj = bpy.context.object
    obj.name = name
    obj.data.name = name
    for vertex in obj.data.vertices:
        x, y, z = vertex.co
        width = 1 - 0.32 * z + 0.07 * sin(4 * z + phase)
        vertex.co = (scale[0] * (x * width + 0.22 * z * z), scale[1] * y * width, scale[2] * z)
    for face in obj.data.polygons:
        face.use_smooth = True
    obj.data.materials.append(material)
    return obj


def aim(obj, target):
    obj.rotation_quaternion = (Vector(target) - obj.location).to_track_quat('-Z', 'Y')


def area(name, location, target, energy, color, width, height):
    light = bpy.data.lights.new(name, 'AREA')
    light.energy = energy
    light.color = color
    light.shape = 'RECTANGLE'
    light.size = width
    light.size_y = height
    obj = bpy.data.objects.new(name, light)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    obj.rotation_mode = 'QUATERNION'
    aim(obj, target)
    return obj


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for directory in (SOURCE, PUBLIC):
        directory.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.name = 'FORGE | Liquid metal'
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.fps = FPS
    scene.render.fps_base = 1
    scene.frame_start = 0
    scene.frame_end = LOOP_FRAMES
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.eevee.taa_render_samples = 24
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.exposure = 0.26

    environment = studio_environment(PUBLIC / 'liquid-metal-studio.hdr')
    world = bpy.data.worlds.new('Softboxes and black studio')
    world.use_nodes = True
    scene.world = world
    nodes = world.node_tree.nodes
    map_node = nodes.new('ShaderNodeTexEnvironment')
    map_node.image = environment
    world.node_tree.links.new(map_node.outputs['Color'], nodes.get('Background').inputs['Color'])
    nodes.get('Background').inputs['Strength'].default_value = 0.92

    chrome = surface('Liquid chrome', (0.69, 0.76, 0.85), 0.97, 0.15, 0.18)
    satin = surface('Satellite chrome', (0.62, 0.70, 0.81), 0.96, 0.18, 0.12)
    floor_material = surface('Floor | black graphite', (0.003, 0.0045, 0.008), 0.01, 0.76, specular=0.025)
    hero, flow_a, flow_b = sculpture(chrome)

    specs = [
        ('Collection', (-1.70, -0.21, 1.02), (0.105, 0.092, 0.26), 0.2),
        ('Training', (-1.26, 0.54, 2.79), (0.10, 0.085, 0.155), 1.8),
        ('Fine-tuning', (1.55, 0.39, 2.50), (0.135, 0.107, 0.22), 3.1),
        ('Evaluation', (1.43, -0.41, 0.83), (0.079, 0.073, 0.115), 4.7),
    ]
    satellites = [droplet(name, scale, phase, satin) for name, _, scale, phase in specs]

    bpy.ops.mesh.primitive_plane_add(size=1000)
    floor = bpy.context.object
    floor.name = 'Studio floor'
    floor.data.materials.append(floor_material)

    camera = bpy.data.objects.new('Liquid metal shot camera', bpy.data.cameras.new('Liquid metal shot camera'))
    bpy.context.collection.objects.link(camera)
    scene.camera = camera
    camera.data.lens = 51
    camera.data.clip_end = 600
    camera.rotation_mode = 'QUATERNION'

    area('Large diffused key', (-3.1, -4.2, 5.5), (0, 0, 1.45), 440, (0.82, 0.91, 1), 4.2, 3.5)
    area('Cool backlight', (1.8, 2.2, 4.2), (0, 0, 1.0), 135, (0.40, 0.65, 1), 4.2, 1.9)
    area('Lime edge strip', (3.2, 1.9, 2.7), (0, 0, 1.3), 72, (0.66, 1, 0.43), 2.4, 1.3)
    area('Ceiling bounce', (-0.4, -1.0, 6.7), (0, 0, 0), 180, (0.69, 0.81, 1), 5, 4)

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 3.9))
    mist = bpy.context.object
    mist.name = 'Atmosphere | soft studio haze'
    mist.scale = (22, 22, 8)
    volume = bpy.data.materials.new('Studio haze')
    volume.use_nodes = True
    volume.node_tree.nodes.clear()
    scatter = volume.node_tree.nodes.new('ShaderNodeVolumeScatter')
    scatter.inputs['Color'].default_value = (0.54, 0.68, 0.84, 1)
    scatter.inputs['Density'].default_value = 0.00085
    scatter.inputs['Anisotropy'].default_value = 0.22
    output = volume.node_tree.nodes.new('ShaderNodeOutputMaterial')
    volume.node_tree.links.new(scatter.outputs['Volume'], output.inputs['Volume'])
    mist.data.materials.append(volume)
    mist.display_type = 'WIRE'

    for frame in range(0, LOOP_FRAMES + 1, 8):
        phase = TAU * (frame % LOOP_FRAMES) / LOOP_FRAMES
        hero.location = (0.06 * sin(phase), 0.02 * cos(phase), 1.65 + 0.08 * cos(phase + 0.6))
        hero.rotation_euler = (0.13 + 0.16 * sin(phase), 0.10 * cos(phase - 0.7), 0.32 + 0.20 * sin(phase - 0.3))
        flow_a.value = 0.50 + 0.45 * cos(phase)
        flow_b.value = 0.50 + 0.44 * sin(phase)
        flow_a.keyframe_insert(data_path='value', frame=frame)
        flow_b.keyframe_insert(data_path='value', frame=frame)
        hero.keyframe_insert(data_path='location', frame=frame)
        hero.keyframe_insert(data_path='rotation_euler', frame=frame)

        for obj, (_, (x, y, z), _, offset) in zip(satellites, specs):
            obj.location = (x + 0.11 * cos(phase + offset), y + 0.15 * sin(phase + offset), z + 0.14 * sin(phase - offset))
            obj.rotation_euler = (0.53 * sin(phase + offset), 0.24 + 0.44 * cos(phase + offset), offset + 0.36 * sin(phase))
            obj.keyframe_insert(data_path='location', frame=frame)
            obj.keyframe_insert(data_path='rotation_euler', frame=frame)

        azimuth = 0.16 + 0.16 * sin(phase - 0.5)
        distance = 8.63 - 0.30 * cos(phase + 0.35)
        camera.location = (distance * sin(azimuth), -distance * cos(azimuth), 3.56 + 0.22 * sin(phase + 0.85))
        aim(camera, (0.0, 0.0, 1.46 + 0.055 * cos(phase)))
        camera.keyframe_insert(data_path='location', frame=frame)
        camera.keyframe_insert(data_path='rotation_quaternion', frame=frame)

    # Centered differences keep the tangent continuous at the loop seam. Equal 8-frame spacing
    # permits explicit smooth handles for each action channel, including both closure keys.
    for action in bpy.data.actions:
        for layer in action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    for curve in bag.fcurves:
                        points = curve.keyframe_points
                        count = len(points)
                        for i, point in enumerate(points):
                            before = points[(i - 1) % (count - 1)].co.y
                            after = points[(i + 1) % (count - 1)].co.y
                            point.handle_left_type = 'FREE'
                            point.handle_right_type = 'FREE'
                            dx = 8 / 3
                            dy = (after - before) / 6
                            point.handle_left = (point.co.x - dx, point.co.y - dy)
                            point.handle_right = (point.co.x + dx, point.co.y + dy)
                        curve.update()

    scene.frame_set(0)
    bpy.ops.object.select_all(action='DESELECT')
    for item in (hero, floor, camera, *satellites):
        item.select_set(True)
    bpy.context.view_layer.objects.active = hero
    bpy.ops.export_scene.gltf(
        filepath=str(PUBLIC / 'liquid-metal.glb'), export_format='GLB',
        use_selection=True, export_cameras=True, export_animations=True,
        export_animation_mode='SCENE', export_frame_range=True, export_frame_step=1,
        export_morph=True, export_morph_normal=True,
    )
    scene.frame_end = LOOP_FRAMES - 1  # Render exactly 480 distinct timeline samples.
    scene.render.filepath = '//frames/liquid-metal_'
    bpy.context.preferences.filepaths.save_version = 0
    for screen in bpy.data.screens:
        for item in screen.areas:
            if item.type == 'VIEW_3D':
                item.spaces.active.region_3d.view_perspective = 'CAMERA'
    bpy.ops.wm.save_as_mainfile(filepath=str(SOURCE / 'liquid-metal.blend'), compress=True)


if __name__ == '__main__':
    build()
