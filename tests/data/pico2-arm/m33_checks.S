.syntax unified
.cpu cortex-m33
.fpu fpv5-sp-d16
.thumb
#include "dcp_instr.inc.S"
#include "dcp_canned.inc.S"

.section .text, "ax"
.word 0x20080000
.word start + 1
.rept 66
.word fault + 1
.endr
.word 0xffffded3, 0x10210142, 0x000001ff, 0x00000000, 0xab123579
.global start
.thumb_func
start: bkpt #0
.thumb_func
fault: mrs r12, ipsr
bkpt #9

.macro at offset, name
.p2align 4
.rept \offset / 2
nop
.endr
.global \name
.thumb_func
.type \name, %function
.size \name, 2
\name:
.endm
.macro check name
.p2align 2
.global \name
.thumb_func
.type \name, %function
.size \name, 2
\name:
.endm

at 2, loop_0x10000004
movs r5, #100
1: subs r5, r5, #1
bne.n 1b
bkpt #0
at 0, loop_0x10000002
movs r5, #100
1: subs r5, r5, #1
bne.n 1b
bkpt #0
at 0, loop_0x10000002_mov
movs r5, #100
1: subs r5, r5, #1
mov r1, r2
bne.n 1b
bkpt #0
check shifted_mac
add r2, r0, r1, lsl #23
mla r3, r4, r5, r2
mov r6, r3
bkpt #0
check load_raw
ldr r0, [r1]
add r2, r0, r3
bkpt #0
check load_store_data
ldr r0, [r1]
str r0, [r2]
bkpt #0
check load_store_addr
ldr r0, [r1]
str r2, [r0]
bkpt #0
check shift_simple
and r0, r1, r2, lsl #3
mov r4, r0
bkpt #0
check shift_complex
and r0, r1, r2, lsl #4
mov r4, r0
bkpt #0
check shift_complex_independent
and r0, r1, r2, lsl #4
mov r4, r5
bkpt #0
check shift_complex_flags
ands r0, r1, r2, lsl #4
mov r4, r5
bkpt #0
check mla_accum
mla r0, r1, r2, r3
mla r0, r4, r5, r0
bkpt #0
check mla_multiplicand
mla r0, r1, r2, r3
mla r0, r0, r5, r4
bkpt #0
check udiv
udiv r0, r1, r2
bkpt #0
check udiv_raw
udiv r0, r1, r2
add r4, r0, r3
bkpt #0
check sdiv
sdiv r0, r1, r2
bkpt #0

at 0, call_aligned
bl 1f
bkpt #0
.p2align 2
1: add.w r0, r0, #1
bx lr
at 0, call_unaligned
bl 1f
bkpt #0
.p2align 2
nop
1: add.w r0, r0, #1
bx lr
at 0, nops
adds r0, #1
nop
adds r0, #1
nop
adds r0, #1
bkpt #0
at 0, it_taken
movs r0, #1
cmp r0, #1
ite eq
moveq r1, #5
movne r1, #6
bkpt #0
at 0, pop_pc
adr r1, 1f
adds r1, #1
push {r1}
nop
pop {pc}
.p2align 2
1: bkpt #0
at 0, fadd_chain
vadd.f32 s0, s0, s2
vadd.f32 s0, s0, s3
vadd.f32 s0, s0, s4
vadd.f32 s0, s0, s5
bkpt #0
at 0, fadd_interleaved
vadd.f32 s0, s0, s2
vadd.f32 s1, s1, s3
vadd.f32 s0, s0, s4
vadd.f32 s1, s1, s5
bkpt #0
at 0, fmac_chain
vmla.f32 s0, s1, s2
vmla.f32 s0, s3, s4
vmov r0, s5
bkpt #0
at 0, fdiv_then_integer
vdiv.f32 s0, s1, s2
add.w r0, r0, #1
add.w r0, r0, #1
bkpt #0
at 0, fdiv_then_read
vdiv.f32 s0, s1, s2
vmov r0, s0
bkpt #0

check acquire_word
lda r0, [r1]
bkpt #0
check acquire_byte
ldab r0, [r1]
bkpt #0
check acquire_half
ldah r0, [r1]
bkpt #0
check release_word
stl r0, [r1]
bkpt #0
check release_byte
stlb r0, [r1]
bkpt #0
check release_half
stlh r0, [r1]
bkpt #0
check exclusive_pair
ldaex r2, [r1]
stlex r3, r0, [r1]
stlex r4, r0, [r1]
bkpt #0
check exclusive_cleared
ldaexb r2, [r1]
clrex
stlexb r3, r0, [r1]
bkpt #0
check exclusive_other_width
ldrexh r2, [r1]
strexh r3, r0, [r1]
bkpt #0
check test_target
tt r0, r1
ttt r2, r1
bkpt #0
check gateway
sg
movs r0, #7
bkpt #0
check limit_registers
msr msplim, r0
msr psplim, r1
mrs r2, msplim
mrs r3, psplim
bkpt #0
check push_within
msr msplim, r0
push {r4-r7}
bkpt #0
check push_past
msr msplim, r0
push {r4-r7}
bkpt #1
check frame_past
msr msplim, r0
sub sp, #128
bkpt #1
check store_past
msr msplim, r0
str r1, [sp, #-16]!
bkpt #1
check go_non_secure
bxns r0
check select_and_round
vmov s0, r0
vmov s1, r1
vcmp.f32 s0, s1
vmrs APSR_nzcv, fpscr
vselgt.f32 s2, s0, s1
vmaxnm.f32 s3, s0, s1
vrinta.f32 s4, s0
vrintm.f32 s5, s0
vcvtp.s32.f32 s6, s0
vmov r0, r1, s2, s3
vmov r2, r3, s4, s5
vmov r4, s6
bkpt #0
check undefined_coprocessor
mcr p1, #0, r0, c0, c0, #0
bkpt #1

check counter
ldr r1, =0xe000edfc
mov r2, #0x01000000
str r2, [r1]
ldr r1, =0xe0001000
movs r2, #0
str r2, [r1, #4]
movs r2, #1
str r2, [r1]
ldr r3, [r1, #4]
nop.w
nop.w
nop.w
nop.w
nop.w
nop.w
nop.w
nop.w
nop.w
nop.w
ldr r4, [r1, #4]
subs r0, r4, r3
bkpt #0
.ltorg

check dcp_fadd
dcp_fadd_m r0, r0, r1
bkpt #0
check dcp_fsub
dcp_fsub_m r0, r0, r1
bkpt #0
check dcp_fmul
dcp_fmul_m r0, r0, r1, r2, r3
bkpt #0
check dcp_fxprod
dcp_fxprod_m r0, r1, r0, r1, r2, r3
bkpt #0
check dcp_fdiv
dcp_fdiv_m r0, r0, r1, r2, r3, r4, r5
bkpt #0
check dcp_fdiv_fast
dcp_fdiv_fast_m r0, r0, r1, r2, r3, r4
bkpt #0
check dcp_fsqrt
dcp_fsqrt_m r0, r0, r2, r3, r4, r5
bkpt #0
check dcp_fsqrt_fast
dcp_fsqrt_fast_m r0, r0, r2, r3, r4, r5
bkpt #0
check dcp_fcmp
dcp_fcmp_m r0, r0, r1
bkpt #0
check dcp_fclassify
dcp_fclassify_m r0, r0
bkpt #0
check dcp_dadd
dcp_dadd_m r0, r1, r0, r1, r2, r3
bkpt #0
check dcp_dsub
dcp_dsub_m r0, r1, r0, r1, r2, r3
bkpt #0
check dcp_dmul
dcp_dmul_m r0, r1, r0, r1, r2, r3, r0, r1, r2, r3, r4, r12, r14
bkpt #0
check dcp_ddiv
dcp_ddiv_m r0, r1, r0, r1, r2, r3, r0, r1, r2, r3, r12
bkpt #0
check dcp_ddiv_fast
dcp_ddiv_fast_m r0, r1, r0, r1, r2, r3, r0, r1, r2, r3, r12
bkpt #0
check dcp_dsqrt
dcp_dsqrt_m r0, r1, r0, r1, r0, r1, r2, r3, r12
bkpt #0
check dcp_dsqrt_fast
dcp_dsqrt_fast_m r0, r1, r0, r1, r0, r1, r2, r3, r12
bkpt #0
check dcp_dcmp
dcp_dcmp_m r0, r0, r1, r2, r3
bkpt #0
check dcp_dclassify
dcp_dclassify_m r0, r0, r1
bkpt #0
check dcp_float2double
dcp_float2double_m r0, r1, r0
bkpt #0
check dcp_double2float
dcp_double2float_m r0, r0, r1
bkpt #0
check dcp_int2double
dcp_int2double_m r0, r1, r0
bkpt #0
check dcp_uint2double
dcp_uint2double_m r0, r1, r0
bkpt #0
check dcp_int2float
dcp_int2float_m r0, r0
bkpt #0
check dcp_uint2float
dcp_uint2float_m r0, r0
bkpt #0
check dcp_double2int
dcp_double2int_m r0, r0, r1
bkpt #0
check dcp_double2uint
dcp_double2uint_m r0, r0, r1
bkpt #0
check dcp_double2int_r
dcp_double2int_r_m r0, r0, r1
bkpt #0
check dcp_double2uint_r
dcp_double2uint_r_m r0, r0, r1
bkpt #0
check dcp_float2int
dcp_float2int_m r0, r0
bkpt #0
check dcp_float2uint
dcp_float2uint_m r0, r0
bkpt #0
check dcp_float2int_r
dcp_float2int_r_m r0, r0
bkpt #0
check dcp_interrupted
WXUP r0, r1
WYUP r2, r3
ADD0
.inst.w 0xfe10f430
ite mi
movmi r12, #1
movpl r12, #0
PXMD r4, r5
PYMD r6, r7
REFD r8, r9
dcp_dmul_m r10, r11, r2, r3, r2, r3, r0, r1, r2, r3, r10, r11, r14
.inst.w 0xfe10f430
ite mi
movmi r10, #1
movpl r10, #0
WXMD r4, r5
WYMD r6, r7
WEFD r8, r9
ADD1
NRDD
RDDA r0, r1
bkpt #0

check interrupts
cpsid i
ldr r1, =0xe000e100
movs r2, #2
str r2, [r1, #0x100]
ldr r3, [r1, #0x100]
ldr r4, [r1, #0]
str r2, [r1, #0]
ldr r5, [r1, #0]
ldr r6, [r1, #0x200]
cpsie i
nop.w
bkpt #0
.ltorg
check protect
ldr r4, =0xe000ed90
ldr r5, [r4]
str r0, [r4, #12]
str r1, [r4, #16]
movs r6, #5
str r6, [r4, #4]
dsb
isb
tt r7, r2
ldr r3, [r2]
str r3, [r2]
bkpt #0
.ltorg
check rcp_seed
mrc p7, #1, r2, c0, c0, #0
mcrr2 p7, #8, r0, r1, c0
mrc2 p7, #1, r3, c0, c0, #0
bkpt #0
check rcp_canary
mrc2 p7, #0, r0, c4, c7, #1
mcr2 p7, #0, r0, c4, c7, #1
bkpt #0
check rcp_bad_canary
mrc2 p7, #0, r0, c4, c7, #1
mcr2 p7, #0, r0, c4, c8, #1
bkpt #1
check rcp_count
mcr2 p7, #4, r0, c1, c0, #0
mcr2 p7, #5, r0, c1, c0, #1
mcr2 p7, #5, r0, c1, c1, #1
bkpt #0
check rcp_equal
mcrr2 p7, #7, r0, r1, c0
bkpt #0
check rcp_random
mrc2 p7, #2, r0, c0, c0, #0
mrc2 p7, #2, r1, c0, c0, #0
mrc2 p7, #2, r2, c0, c0, #0
bkpt #0
check rcp_wrong_parity
mcrr2 p7, #7, r0, r1, c8
bkpt #1
check rcp_delayed
mcrr p7, #7, r0, r0, c0
bkpt #0

check gpioc_words
mcr p0, #0, r0, c0, c0
mcr p0, #0, r1, c0, c4
mrc p0, #0, r2, c0, c0
mrc p0, #0, r3, c0, c4
mcr p0, #1, r1, c0, c0
mrc p0, #0, r4, c0, c0
mcr p0, #2, r1, c0, c0
mrc p0, #0, r5, c0, c0
mcr p0, #3, r0, c0, c0
mrc p0, #0, r6, c0, c0
bkpt #0
check gpioc_bits
movs r0, #5
movs r1, #1
movs r2, #0
mcrr p0, #4, r0, r1, c4
mcrr p0, #4, r0, r1, c0
mrc p0, #0, r3, c0, c0
mcrr p0, #5, r0, r2, c0
mrc p0, #0, r4, c0, c0
mcr p0, #5, r0, c0, c0
mrc p0, #0, r5, c0, c0
mcr p0, #6, r0, c0, c0
mcr p0, #7, r1, c0, c4
mrrc p0, #0, r6, r7, c4
mrc p0, #0, r1, c0, c0
bkpt #0
