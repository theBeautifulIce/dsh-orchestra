import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createMeshCardPlayer, evaluateMeshRig, validateMeshRig, type MeshRig } from '../../src/client/panel/role-motion-engine.js';

const rig = JSON.parse(readFileSync(new URL('../../src/client/panel/assets/zhuang.mesh-rig.json', import.meta.url), 'utf8')) as MeshRig;

describe('角色双形态参数网格', () => {
  it('常态、变身、大招、回归共用一条连续的24秒时间线', () => {
    validateMeshRig(rig);
    for (const [seconds, normal, ultimate] of [[0, 1, 0], [12, 1, 0], [13, 0.5, 0.5], [14, 0, 1], [22, 0, 1], [24, 1, 0]]) {
      const result = evaluateMeshRig(rig, seconds!);
      expect(result.meshes.find(mesh => mesh.id === 'NormalForm')?.opacity).toBeCloseTo(normal!, 5);
      expect(result.meshes.find(mesh => mesh.id === 'UltimateForm')?.opacity).toBeCloseTo(ultimate!, 5);
    }
    const start = evaluateMeshRig(rig, 0);
    const loop = evaluateMeshRig(rig, 24);
    expect(loop.meshes.map(mesh => Array.from(mesh.vertices))).toEqual(start.meshes.map(mesh => Array.from(mesh.vertices)));
  });

  it('两个形态都有局部网格运动，画面不是整张立绘平移', () => {
    for (const [restTime, movingTime, id] of [[0, 1.7, 'NormalForm'], [14, 15.7, 'UltimateForm']] as const) {
      const rest = evaluateMeshRig(rig, restTime).meshes.find(mesh => mesh.id === id)!;
      const moving = evaluateMeshRig(rig, movingTime).meshes.find(mesh => mesh.id === id)!;
      expect(Array.from(moving.vertices).every(Number.isFinite)).toBe(true);
      const deltas = Array.from(moving.vertices, (value, index) => value - rest.vertices[index]!);
      expect(Math.max(...deltas.map(Math.abs))).toBeGreaterThan(0.02);
      expect(new Set(deltas.map(value => value.toFixed(4))).size).toBeGreaterThan(100);
    }
  });

  it('校验网格索引、数值、形变长度以及有序时间轴', () => {
    const broken = structuredClone(rig);
    broken.meshes[0]!.indices[0] = 65535;
    expect(() => validateMeshRig(broken)).toThrow('geometry');
    broken.meshes[0]!.indices[0] = 0;
    broken.meshes[0]!.deformations[0]!.positive.pop();
    expect(() => validateMeshRig(broken)).toThrow('deformation');
    const badTime = structuredClone(rig);
    badTime.motions.cycle!.curves[0]!.keys[1]![0] = -1;
    expect(() => validateMeshRig(badTime)).toThrow('key');
    const badPosition = structuredClone(rig);
    badPosition.meshes[0]!.positions[0] = Number.NaN;
    expect(() => validateMeshRig(badPosition)).toThrow('geometry');
  });

  it('大招玉体中部不使用裙摆形变，侧边能量仍可运动', () => {
    const ultimate = rig.meshes.find(mesh => mesh.form === 'ultimate')!;
    const energy = ultimate.deformations.find(shape => shape.parameter === 'ParamClothSway')!;
    let middleCount = 0;
    for (let i = 0; i < ultimate.uvs.length; i += 2) {
      const x = ultimate.uvs[i]!;
      if (x >= 0.40 && x <= 0.65) {
        expect(Math.abs(energy.positive[i]!)).toBe(0);
        expect(Math.abs(energy.positive[i + 1]!)).toBe(0);
        expect(Math.abs(energy.negative[i]!)).toBe(0);
        expect(Math.abs(energy.negative[i + 1]!)).toBe(0);
        middleCount += 1;
      }
    }
    expect(middleCount).toBeGreaterThan(100);
    expect(Math.max(...energy.positive.map(Math.abs))).toBeGreaterThan(0.05);
  });

  it('异常时钟和指针不会把NaN传入渲染，越界指针会被限幅', () => {
    const start = evaluateMeshRig(rig, 0);
    expect(evaluateMeshRig(rig, Number.NaN, { x: Infinity, y: NaN }).parameters).toEqual(start.parameters);
    const a = evaluateMeshRig(rig, 1, { x: 100, y: -100 });
    const b = evaluateMeshRig(rig, 1, { x: 1, y: 0 });
    expect(a.parameters).toEqual(b.parameters);
    expect(evaluateMeshRig(rig, -1).parameters).toEqual(evaluateMeshRig(rig, 23).parameters);
  });

  it('没有WebGL时明确失败，让上层使用已有静态回退', async () => {
    const canvas = { getContext: () => null } as unknown as HTMLCanvasElement;
    await expect(createMeshCardPlayer(canvas, { rig, textures: ['normal', 'ultimate'] })).rejects.toThrow('WebGL');
  });
});
