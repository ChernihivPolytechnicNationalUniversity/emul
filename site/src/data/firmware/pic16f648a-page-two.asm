        #include <p16f648a.inc>
        __CONFIG 0x3F38
        org 0

        clrf    PORTB
        banksel TRISB
        movlw   b'10111101'    ; RB6 and RB1 are outputs
        movwf   TRISB
        banksel PORTB
        pagesel pattern
        call    pattern
        pagesel resume
resume  movwf   PORTB
        sleep
        goto    $-1
        org     0x0800         ; First word on the second program page
pattern retlw   0x40           ; Return the pattern in W
        end
