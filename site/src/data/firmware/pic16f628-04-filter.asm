        #include <p16f628.inc>
        __CONFIG 0x3F38
        org 0

        clrf    PORTB
        banksel TRISB
        bcf     TRISB,3
        movlw   .199
        movwf   PR2
        banksel CCPR1L
        movlw   .150          ; 150 out of 200 counts high
        movwf   CCPR1L
        movlw   0x0C
        movwf   CCP1CON
        movlw   5             ; Timer2 on, divide by four
        movwf   T2CON
idle    goto    idle
        end
