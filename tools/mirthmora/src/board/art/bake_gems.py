"""Bake the original six MIRTHMORA gem sculpts for the straight-on game board.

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
        ['a7042f', 'f1265f', 'ff537d', 'ff7697', 'd60947'],
        (0, -0.12), 0.52,
    ),
    'sapphire': (
        [(0, -0.97), (0.60, -0.60), (0.70, 0.16), (0.48, 0.64),
         (0, 0.97), (-0.48, 0.64), (-0.70, 0.16), (-0.60, -0.60)],
        ['0c57a7', '159be2', '2ccfff', '7fedff', '0e70c2'],
        (0.02, 0.08), 0.64,
    ),
    'gold': (
        radial(10, 0.99, 1.0, math.pi / 2, 0.56),
        ['aa540d', 'ffc53c', 'ffe261', 'fff38d', 'eb8617'],
        (0, 0.03), 0.38,
    ),
    'emerald': (
        [(-0.78, -0.73), (-0.29, -0.78), (0.18, -0.68), (0.56, -0.43),
         (0.78, -0.07), (0.87, 0.33), (0.90, 0.85), (0.39, 0.78),
         (-0.03, 0.72), (-0.40, 0.51), (-0.66, 0.22), (-0.80, -0.17)],
        ['006956', '04ba81', '18dfa0', '5effba', '009b70'],
        (-0.02, -0.05), 0.49,
    ),
    'amethyst': (
        [(-0.06, -0.94), (0.08, -0.94), (0.83, -0.13), (0.87, 0.03),
         (0.10, 0.93), (-0.09, 0.93), (-0.86, 0.03), (-0.82, -0.13)],
        ['6220a2', '9d40df', 'bc61ff', 'de92ff', '8023cc'],
        (0.04, 0.03), 0.56,
    ),
    'amber': (
        radial(8, 0.90, 0.83, math.pi / 8),
        ['a73f0f', 'ec671a', 'ff962d', 'ffc16b', 'd65110'],
        (0.02, 0), 0.62,
    ),
}


def material(name, hex_color, roughness=0.24):
    color = rgb(hex_color)
    result = bpy.data.materials.new(name)
    result.diffuse_color = (*color, 1.0)
    result.use_nodes = True
    shader = result.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = (*color, 1.0)
    shader.inputs['Metallic'].default_value = 0.19
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Coat Weight'].default_value = 0.44
    shader.inputs['Coat Roughness'].default_value = 0.21
    shader.inputs['Specular IOR Level'].default_value = 0.42
    return result


def ring(points, factor, height, center):
    return [
        (center[0] + (x - center[0]) * factor, center[1] + (y - center[1]) * factor, height)
        for x, y in points
    ]


def sculpt(name, points, colors, center, table_scale):
    size = len(points)
    vertices = (
        ring(points, 0.82, -0.14, center)
        + ring(points, 1.0, 0.00, center)
        + ring(points, 0.92, 0.14, center)
        + ring(points, table_scale, 0.43, center)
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
        ])
        assignments.extend([0, (4, 1, 2)[index % 3], (0, 1, 4, 2)[index % 4], (2, 4, 1, 3)[index % 4]])
    faces.append(tuple(range(3 * size, 4 * size)))
    assignments.append(2)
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
    bevel.width = 0.013
    bevel.segments = 2
    bevel.harden_normals = True

    detail = None
    if name == 'emerald':
        vein = bpy.data.curves.new('Polished leaf vein', 'CURVE')
        vein.dimensions = '3D'
        vein.resolution_u = 12
        vein.bevel_depth = 0.017
        vein.bevel_resolution = 3
        spline = vein.splines.new('BEZIER')
        vein_coords = [(-0.57, -0.53, 0.34), (-0.26, -0.30, 0.45),
                       (0.05, -0.05, 0.46), (0.36, 0.26, 0.445), (0.68, 0.60, 0.28)]
        spline.bezier_points.add(len(vein_coords) - 1)
        for point, coord in zip(spline.bezier_points, vein_coords):
            point.co = coord
            point.handle_left_type = 'AUTO'
            point.handle_right_type = 'AUTO'
        spline.bezier_points[0].radius = 0.2
        spline.bezier_points[-1].radius = 0.1
        vein.materials.append(material('Mint vein', '8affbd'))
        detail = bpy.data.objects.new('Mint vein', vein)
        bpy.context.collection.objects.link(detail)

    return gem, detail


def light(name, position, power, color, size):
    data = bpy.data.lights.new(name, 'AREA')
    data.energy = power
    data.color = color
    data.shape = 'DISK'
    data.size = size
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

    light('Warm upper softbox', (-2, 3.0, 4.7), 560, (1.0, 0.91, 0.86), 3.2)
    light('Cool right reflection', (2.9, 1, 3.3), 410, (0.65, 0.78, 1.0), 2.1)
    light('Warm lower edge', (-0.7, -3.3, 2.2), 240, (1.0, 0.81, 0.66), 1.9)
    light('Pinlight', (-1.0, 1.1, 3.0), 48, (1.0, 1.0, 1.0), 0.45)

    scene = bpy.context.scene
    scene.camera = camera
    scene.render.engine = 'BLENDER_EEVEE_NEXT'
    scene.world.use_nodes = True
    scene.world.node_tree.nodes['Background'].inputs[0].default_value = (0.22, 0.19, 0.27, 1.0)
    scene.world.node_tree.nodes['Background'].inputs[1].default_value = 0.24
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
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
