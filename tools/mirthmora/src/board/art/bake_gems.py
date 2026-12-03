"""Bake MIRTHMORA's six original jewelry cuts for the straight-on board.

Run blender -b -t 2 --python src/board/art/bake_gems.py -- <output directory>.
Use atlas.py afterward to assemble the transparent bakes into the shipped atlas.
"""
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector


def rgb(hex_color):
    channels = [int(hex_color[n:n + 2], 16) / 255 for n in (0, 2, 4)]
    return tuple(
        value / 12.92 if value < 0.04045 else ((value + 0.055) / 1.055) ** 2.4
        for value in channels
    )


def radial(count, width, height, angle, inner=1.0):
    return [
        (
            math.cos(angle + index * math.tau / count) * width * (inner if index % 2 else 1),
            math.sin(angle + index * math.tau / count) * height * (inner if index % 2 else 1),
        )
        for index in range(count)
    ]


GEMS = {
    'ruby': (
        [(-0.02, -0.95), (0.40, -0.61), (0.68, -0.31), (0.89, 0.02),
         (0.93, 0.33), (0.82, 0.61), (0.63, 0.76), (0.36, 0.77),
         (0.13, 0.63), (0.0, 0.46), (-0.13, 0.63), (-0.36, 0.77),
         (-0.63, 0.76), (-0.82, 0.61), (-0.93, 0.33), (-0.89, 0.02),
         (-0.68, -0.31), (-0.40, -0.61)],
        ['4e0214', '9e0928', 'ed1747', 'ff5770', 'b10835', 'ff97a1'],
        (0, -0.19), 0.44,
    ),
    'sapphire': (
        [(0, -1.00), (0.49, -0.62), (0.61, -0.23), (0.59, 0.30),
         (0.30, 0.67), (0, 1.02), (-0.33, 0.68), (-0.60, 0.28),
         (-0.61, -0.30), (-0.43, -0.67)],
        ['031e54', '103ca9', '1689eb', '38cffc', '075bc5', 'a2eeff'],
        (-0.13, 0.04), 0.52,
    ),
    'gold': (
        radial(10, 1.04, 1.02, math.pi / 2, 0.57),
        ['653208', 'b4680a', 'f6b523', 'ffe76c', 'db8910', 'fff1a8'],
        (0, 0.01), 0.32,
    ),
    'emerald': (
        [(-0.88, -0.77), (-0.41, -0.81), (0.04, -0.72), (0.40, -0.53),
         (0.70, -0.18), (0.84, 0.25), (0.93, 0.88), (0.47, 0.84),
         (0.01, 0.75), (-0.43, 0.45), (-0.72, 0.09), (-0.83, -0.24)],
        ['034834', '077553', '09bb81', '4aebad', '008a5d', '9affa0'],
        (0.07, -0.02), 0.47,
    ),
    'amethyst': (
        [(-0.07, -0.89), (0.07, -0.89), (0.98, -0.05), (0.98, 0.06),
         (0.07, 0.90), (-0.07, 0.90), (-0.98, 0.06), (-0.98, -0.05)],
        ['25034d', '67129a', 'a437e5', 'db7bff', '8224bf', 'f1b4ff'],
        (0.01, 0.02), 0.45,
    ),
    'amber': (
        radial(8, 1.02, 0.81, math.pi / 8),
        ['63140a', 'ae3709', 'ee6c17', 'ffa143', 'c0450a', 'ffe0a0'],
        (0.07, 0), 0.50,
    ),
}


def material(name, hex_color, roughness=0.17):
    color = rgb(hex_color)
    result = bpy.data.materials.new(name)
    result.diffuse_color = (*color, 1.0)
    result.use_nodes = True
    shader = result.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color, 1.0)
    shader.inputs['Metallic'].default_value = 0.36
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Coat Weight'].default_value = 0.56
    shader.inputs['Coat Roughness'].default_value = 0.12
    shader.inputs['Specular IOR Level'].default_value = 0.43
    shader.inputs['IOR'].default_value = 1.78
    return result


def ring(points, factor, height, center, step=0.0):
    return [
        (center[0] + (x - center[0]) * factor, center[1] + (y - center[1]) * factor,
         height + step * (index % 2))
        for index, (x, y) in enumerate(points)
    ]


def sculpt(name, points, colors, center, table_scale):
    size = len(points)
    table_height = 0.55
    vertices = (
        ring(points, 0.79, -0.29, center)
        + ring(points, 1.00, -0.03, center)
        + ring(points, 0.96, 0.13, center)
        + ring(points, (0.96 + table_scale) * 0.55, 0.35, center, 0.055)
        + ring(points, table_scale, table_height, center)
        + [(center[0] - 0.09, center[1] + 0.07, table_height - 0.04)]
    )
    faces = [tuple(reversed(range(size)))]
    assignments = [0]
    for index in range(size):
        following = (index + 1) % size
        faces.extend([
            (index, following, size + following, size + index),
            (size + index, size + following, 2 * size + following, 2 * size + index),
            (2 * size + index, 2 * size + following, 3 * size + following),
            (2 * size + index, 3 * size + following, 3 * size + index),
            (3 * size + index, 3 * size + following, 4 * size + following),
            (3 * size + index, 4 * size + following, 4 * size + index),
            (4 * size + index, 4 * size + following, 5 * size),
        ])
        assignments.extend([
            0, (4, 1, 3, 0)[index % 4],
            (1, 3, 4, 2)[index % 4], (2, 1, 3, 4)[index % 4],
            (5, 2, 4, 1)[index % 4], (1, 3, 1, 2)[index % 4],
            (2, 2, 4, 2, 3)[index % 5],
        ])
    data = bpy.data.meshes.new(f'{name} facets')
    data.from_pydata(vertices, [], faces)
    data.update()
    gem = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(gem)
    for index, color in enumerate(colors):
        data.materials.append(material(f'{name} facet {index + 1}', color))
    for face, assignment in zip(data.polygons, assignments):
        face.material_index = assignment

    bevel = gem.modifiers.new('Polished edges', 'BEVEL')
    bevel.width = 0.018
    bevel.segments = 3
    bevel.limit_method = 'ANGLE'
    bevel.angle_limit = math.radians(16)
    bevel.harden_normals = True

    detail = None
    if name == 'emerald':
        vein = bpy.data.curves.new('Polished leaf vein', 'CURVE')
        vein.dimensions = '3D'
        vein.resolution_u = 12
        vein.bevel_depth = 0.025
        vein.bevel_resolution = 3
        spline = vein.splines.new('BEZIER')
        vein_coords = [(-0.59, -0.54, 0.32), (-0.28, -0.29, 0.55),
                       (0.05, -0.05, 0.55), (0.39, 0.31, 0.54), (0.71, 0.63, 0.34)]
        spline.bezier_points.add(len(vein_coords) - 1)
        for point, coord in zip(spline.bezier_points, vein_coords):
            point.co = coord
            point.handle_left_type = 'AUTO'
            point.handle_right_type = 'AUTO'
        spline.bezier_points[0].radius = 0.35
        spline.bezier_points[-1].radius = 0.23
        vein.materials.append(material('Mint vein', '8affbd'))
        detail = bpy.data.objects.new('Mint vein', vein)
        bpy.context.collection.objects.link(detail)

    return gem, detail


def light(name, position, power, color, width, height):
    data = bpy.data.lights.new(name, 'AREA')
    data.energy = power
    data.color = color
    data.shape = 'RECTANGLE'
    data.size = width
    data.size_y = height
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    obj.location = position
    obj.rotation_euler = (-Vector(position)).to_track_quat('-Z', 'Y').to_euler()


def main():
    target = Path(sys.argv[sys.argv.index('--') + 1])
    target.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    bpy.ops.object.camera_add(location=(0, 0, 6))
    camera = bpy.context.object
    camera.data.type = 'ORTHO'
    camera.data.ortho_scale = 2.24

    light('Warm upper softbox', (-2.5, 2.8, 3.8), 440, (1.0, 0.92, 0.85), 3.0, 1.5)
    light('Cool rim strip', (2.7, 1.2, 2.45), 245, (0.66, 0.85, 1.0), 0.52, 3.6)
    light('Warm lower bounce', (0.6, -3.45, 1.6), 120, (1.0, 0.77, 0.59), 2.7, 1.4)
    light('Upper glint', (-1.15, 1.4, 2.6), 55, (1.0, 1.0, 1.0), 0.28, 1.05)

    scene = bpy.context.scene
    scene.camera = camera
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 112
    scene.cycles.use_denoising = False
    scene.world.use_nodes = True
    scene.world.node_tree.nodes['Background'].inputs[0].default_value = (0.30, 0.29, 0.41, 1.0)
    scene.world.node_tree.nodes['Background'].inputs[1].default_value = 0.44
    scene.view_settings.view_transform = 'Khronos PBR Neutral'
    scene.view_settings.exposure = -0.16
    scene.render.film_transparent = True
    scene.render.resolution_x = 192
    scene.render.resolution_y = 192
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'

    for name, args in GEMS.items():
        gem, detail = sculpt(name, *args)
        scene.render.filepath = str(target / f'{name}.png')
        bpy.ops.render.render(write_still=True)
        bpy.data.objects.remove(gem, do_unlink=True)
        if detail:
            bpy.data.objects.remove(detail, do_unlink=True)


if __name__ == '__main__':
    main()
