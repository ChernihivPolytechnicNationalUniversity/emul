        #include <p16f627.inc>
        __CONFIG 0x3F3A
        org 0

count   equ     0x20
state   equ     0x21
        movlw   0x08
        movwf   state
        movwf   PORTB
        banksel TRISB
        bcf     TRISB,3
        movlw   b'10000111'   ; Timer0 uses Fosc/4, prescaler 1:256
        movwf   OPTION_REG
        banksel PORTB
        clrf    TMR0
cycle   movlw   4
        movwf   count
wait0   btfss   INTCON,T0IF
        goto    wait0
        bcf     INTCON,T0IF
        decfsz  count,f
        goto    wait0
        movlw   0x08
        xorwf   state,f
        movf    state,w
        movwf   PORTB
        goto    cycle
        end
