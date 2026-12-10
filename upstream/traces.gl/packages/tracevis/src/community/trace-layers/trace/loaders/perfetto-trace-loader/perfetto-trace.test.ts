import * as protobuf from 'protobufjs';
import { describe, expect, it, vi } from 'vitest';

import { parsePerfettoTraceToArrow } from './perfetto-trace';

import type { ArrowTraceConsumer } from './perfetto-trace';
import type { RecordBatch } from 'apache-arrow';

/** Encodes packet bodies as the length-delimited stream consumed by the Perfetto parser. */
function encodePackets(...packets: protobuf.Writer[]): Uint8Array {
  const stream = protobuf.Writer.create();

  for (const packet of packets) {
    stream.bytes(packet.finish());
  }

  return stream.finish();
}

/** Encodes a track descriptor with optional parent, process, and thread ownership. */
function encodeTrackDescriptor(
  uuid: number,
  name: string,
  parentUuid?: number,
  processId?: number,
  threadId?: number,
): protobuf.Writer {
  const packet = protobuf.Writer.create();
  const descriptor = packet.uint32(482).fork();

  descriptor.uint32(10).string(name);
  descriptor.uint32(16).uint64(uuid);

  if (parentUuid !== undefined) {
    descriptor.uint32(40).uint64(parentUuid);
  }

  if (processId !== undefined && threadId === undefined) {
    descriptor.uint32(26).fork().uint32(8).int32(processId).ldelim();
  }

  if (threadId !== undefined) {
    const thread = descriptor.uint32(34).fork();

    if (processId !== undefined) {
      thread.uint32(8).int32(processId);
    }

    thread.uint32(16).int32(threadId).ldelim();
  }

  descriptor.ldelim();
  return packet;
}

/** Encodes a standalone process descriptor packet. */
function encodeProcessDescriptor(processId: number, name: string): protobuf.Writer {
  const packet = protobuf.Writer.create();
  packet.uint32(42).fork().uint32(8).int32(processId).uint32(50).string(name).ldelim();
  return packet;
}

/** Encodes a standalone thread descriptor packet. */
function encodeThreadDescriptor(
  threadId: number,
  processId: number,
  name: string,
): protobuf.Writer {
  const packet = protobuf.Writer.create();
  packet
    .uint32(50)
    .fork()
    .uint32(8)
    .int32(processId)
    .uint32(16)
    .int32(threadId)
    .uint32(42)
    .string(name)
    .ldelim();
  return packet;
}

/** Encodes a slice-begin, slice-end, or instantaneous track event packet. */
function encodeTrackEvent(
  trackUuid: number,
  timestamp: number,
  eventType: 1 | 2 | 3,
  name?: string,
): protobuf.Writer {
  const packet = protobuf.Writer.create();
  const event = packet.uint32(90).fork();

  event.uint32(8).int32(eventType);
  event.uint32(64).uint64(timestamp);
  event.uint32(88).uint64(trackUuid);

  if (name !== undefined) {
    event.uint32(186).string(name);
  }

  event.ldelim();
  return packet;
}

/** Creates a mock consumer that records Arrow batches and completion callbacks. */
function createConsumer(): ArrowTraceConsumer {
  return {
    onRecordBatch: vi.fn(),
    onError: vi.fn(),
    onEnd: vi.fn(),
  };
}

/** Returns the Arrow record batches emitted for one logical Perfetto table. */
function getTableBatches(
  consumer: ArrowTraceConsumer,
  table: Parameters<ArrowTraceConsumer['onRecordBatch']>[0],
): RecordBatch[] {
  return vi
    .mocked(consumer.onRecordBatch)
    .mock.calls.filter(([emittedTable]) => emittedTable === table)
    .map(([, batch]) => batch);
}

describe('parsePerfettoTraceToArrow', () => {
  it('emits process, thread, and owned track descriptors as Arrow batches', async () => {
    const consumer = createConsumer();
    const buffer = encodePackets(
      encodeProcessDescriptor(42, 'trainer'),
      encodeThreadDescriptor(7, 42, 'worker'),
      encodeTrackDescriptor(101, 'process track', undefined, 42),
      encodeTrackDescriptor(102, 'thread track', 101, 42, 7),
    );

    await parsePerfettoTraceToArrow(buffer, consumer);

    const [processes] = getTableBatches(consumer, 'processes');
    expect(processes?.numRows).toBe(1);
    expect(processes?.getChild('pid')?.get(0)).toBe(42);
    expect(processes?.getChild('name')?.get(0)).toBe('trainer');

    const [threads] = getTableBatches(consumer, 'threads');
    expect(threads?.numRows).toBe(1);
    expect(threads?.getChild('tid')?.get(0)).toBe(7);
    expect(threads?.getChild('pid')?.get(0)).toBe(42);
    expect(threads?.getChild('name')?.get(0)).toBe('worker');

    const [tracks] = getTableBatches(consumer, 'tracks');
    expect(tracks?.numRows).toBe(2);
    expect(tracks?.getChild('track_uuid')?.get(0)).toBe(101n);
    expect(tracks?.getChild('type')?.get(0)).toBe('process');
    expect(tracks?.getChild('pid')?.get(0)).toBe(42);
    expect(tracks?.getChild('track_uuid')?.get(1)).toBe(102n);
    expect(tracks?.getChild('parent_track_uuid')?.get(1)).toBe(101n);
    expect(tracks?.getChild('type')?.get(1)).toBe('thread');
    expect(tracks?.getChild('tid')?.get(1)).toBe(7);

    expect(consumer.onError).not.toHaveBeenCalled();
    expect(consumer.onEnd).toHaveBeenCalledOnce();
  });

  it('emits completed and instantaneous slices with their Arrow timestamps', async () => {
    const consumer = createConsumer();
    const buffer = encodePackets(
      encodeTrackEvent(101, 100, 1, 'forward'),
      encodeTrackEvent(101, 160, 2),
      encodeTrackEvent(101, 200, 3, 'marker'),
    );

    await parsePerfettoTraceToArrow(buffer, consumer);

    const [slices] = getTableBatches(consumer, 'slices');
    expect(slices?.numRows).toBe(2);
    expect(slices?.getChild('track_uuid')?.get(0)).toBe(101n);
    expect(slices?.getChild('ts')?.get(0)).toBe(100n);
    expect(slices?.getChild('dur')?.get(0)).toBe(60n);
    expect(slices?.getChild('name')?.get(0)).toBe('forward');
    expect(slices?.getChild('ts')?.get(1)).toBe(200n);
    expect(slices?.getChild('dur')?.get(1)).toBe(0n);
    expect(slices?.getChild('name')?.get(1)).toBe('marker');
    expect(consumer.onError).not.toHaveBeenCalled();
    expect(consumer.onEnd).toHaveBeenCalledOnce();
  });

  it('flushes full batches independently and emits each remaining partial batch', async () => {
    const consumer = createConsumer();
    const buffer = encodePackets(
      encodeProcessDescriptor(1, 'process one'),
      encodeProcessDescriptor(2, 'process two'),
      encodeProcessDescriptor(3, 'process three'),
      encodeThreadDescriptor(11, 1, 'thread one'),
      encodeThreadDescriptor(12, 2, 'thread two'),
      encodeThreadDescriptor(13, 3, 'thread three'),
      encodeTrackDescriptor(21, 'track one'),
      encodeTrackDescriptor(22, 'track two'),
      encodeTrackDescriptor(23, 'track three'),
      encodeTrackEvent(21, 100, 3, 'event one'),
      encodeTrackEvent(22, 200, 3, 'event two'),
      encodeTrackEvent(23, 300, 3, 'event three'),
    );

    await parsePerfettoTraceToArrow(buffer, consumer, 2);

    for (const table of ['processes', 'threads', 'tracks', 'slices'] as const) {
      expect(getTableBatches(consumer, table).map((batch) => batch.numRows)).toEqual([2, 1]);
    }

    expect(consumer.onRecordBatch).toHaveBeenCalledTimes(8);
    expect(consumer.onError).not.toHaveBeenCalled();
    expect(consumer.onEnd).toHaveBeenCalledOnce();
  });

  it('emits repeated track, process, and thread descriptors only once', async () => {
    const consumer = createConsumer();
    const buffer = encodePackets(
      encodeProcessDescriptor(42, 'original process'),
      encodeProcessDescriptor(42, 'duplicate process'),
      encodeThreadDescriptor(7, 42, 'original thread'),
      encodeThreadDescriptor(7, 42, 'duplicate thread'),
      encodeTrackDescriptor(101, 'original track'),
      encodeTrackDescriptor(101, 'duplicate track'),
    );

    await parsePerfettoTraceToArrow(buffer, consumer);

    const [processes] = getTableBatches(consumer, 'processes');
    const [threads] = getTableBatches(consumer, 'threads');
    const [tracks] = getTableBatches(consumer, 'tracks');

    expect(processes?.numRows).toBe(1);
    expect(processes?.getChild('name')?.get(0)).toBe('original process');
    expect(threads?.numRows).toBe(1);
    expect(threads?.getChild('name')?.get(0)).toBe('original thread');
    expect(tracks?.numRows).toBe(1);
    expect(tracks?.getChild('name')?.get(0)).toBe('original track');
    expect(consumer.onError).not.toHaveBeenCalled();
    expect(consumer.onEnd).toHaveBeenCalledOnce();
  });

  it('completes an empty trace without emitting Arrow batches', async () => {
    const consumer = createConsumer();

    await parsePerfettoTraceToArrow(new Uint8Array(), consumer);

    expect(consumer.onRecordBatch).not.toHaveBeenCalled();
    expect(consumer.onError).not.toHaveBeenCalled();
    expect(consumer.onEnd).toHaveBeenCalledOnce();
  });

  it('initializes an independent protobuf decoder for each parsing request', async () => {
    const fromJsonSpy = vi.spyOn(protobuf.Root, 'fromJSON');
    const firstConsumer = createConsumer();
    const secondConsumer = createConsumer();

    try {
      await parsePerfettoTraceToArrow(new Uint8Array(), firstConsumer);
      await parsePerfettoTraceToArrow(new Uint8Array(), secondConsumer);

      expect(fromJsonSpy).toHaveBeenCalledTimes(2);
      expect(firstConsumer.onEnd).toHaveBeenCalledOnce();
      expect(secondConsumer.onEnd).toHaveBeenCalledOnce();
    } finally {
      fromJsonSpy.mockRestore();
    }
  });

  it('reports malformed protobuf packets through the error callback', async () => {
    const consumer = createConsumer();

    await expect(parsePerfettoTraceToArrow(Uint8Array.of(128), consumer)).resolves.toBeUndefined();

    expect(consumer.onRecordBatch).not.toHaveBeenCalled();
    expect(consumer.onError).toHaveBeenCalledOnce();
    expect(vi.mocked(consumer.onError).mock.calls[0]?.[0]).toBeInstanceOf(Error);
    expect(consumer.onEnd).not.toHaveBeenCalled();
  });
});
