        #include <p16f627.inc>
        __CONFIG 0x3F38
        org 0

        clrf    PORTB
        banksel TRISB
        bcf     TRISB,3
        movlw   0x87          ; Internal clock divided by 256
        movwf   OPTION_REG
        banksel TMR0
        clrf    TMR0
        bcf     INTCON,T0IF
again   movlw   .4
        movwf   0x20          ; Number of overflows per half-cycle
wait0   btfss   INTCON,T0IF
        goto    wait0
        bcf     INTCON,T0IF
        decfsz  0x20,f
        goto    wait0
        movlw   0x08
        xorwf   PORTB,f       ; Toggle RB3
        goto    again
        end
